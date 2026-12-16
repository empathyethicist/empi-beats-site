"""Build and test an unsigned preview outside the source tree. No signing credentials."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_STORED

root = Path(__file__).resolve().parent
api = Path(os.environ["ANDROID_JAR"]).resolve(strict=True)
d8 = Path(os.environ["R8_JAR"]).resolve(strict=True)
aapt = Path(os.environ["BUILD_TOOLS"]).resolve(strict=True) / "aapt2"
output = Path(sys.argv[1]).resolve()
if output.exists() or root.parent in output.parents:
    raise SystemExit("Provide an unused output file outside this repository")


def run(*args):
    subprocess.run(args, cwd=root, check=True)


def build(tmp):
    kit = tmp / "assets/kit"
    icon = tmp / "res/drawable-nodpi"
    for d in [kit, icon, tmp / "classes", tmp / "tests", tmp / "dex"]:
        d.mkdir(parents=True)
    javac = ["java", "--module", "jdk.compiler/com.sun.tools.javac.Main", "--release", "17"]
    run(*javac, "-d", tmp / "tests", "src/PadMidi.java", "test/PadMidiTest.java")
    run("java", "-ea", "-cp", tmp / "tests", "com.empibeats.studio.preview.PadMidiTest")
    run(*javac, "-classpath", api, "-d", tmp / "classes", *sorted((root / "src").glob("*.java")))
    with ZipFile(tmp / "classes.jar", "w") as jar:
        for path in sorted((tmp / "classes").rglob("*.class")):
            jar.write(path, path.relative_to(tmp / "classes"))
    run("java", "-Xmx512m", "-cp", d8, "com.android.tools.r8.D8", "--lib", api,
        "--min-api", "26", "--output", tmp / "dex", tmp / "classes.jar")
    run("node", "kit.mjs", kit)
    shutil.copyfile(root.parent / "static/studio-app/img/icon-192.png", icon / "icon.png")
    run(aapt, "compile", "--dir", tmp / "res", "-o", tmp / "resources.zip")
    apk = tmp / "unsigned.apk"
    run(aapt, "link", "-I", api, "--manifest", "AndroidManifest.xml",
        "-A", tmp / "assets", "-0", "wav", "-o", apk, tmp / "resources.zip")
    with ZipFile(apk, "a") as archive:
        archive.write(tmp / "dex/classes.dex", "classes.dex")
    with ZipFile(apk) as archive:
        for i in range(64):
            name = f"assets/kit/{i}.wav"
            if archive.getinfo(name).compress_type != ZIP_STORED or archive.read(name) != (kit / f"{i}.wav").read_bytes():
                raise SystemExit(f"Invalid kit asset {name}")
    with output.open("xb") as dest, apk.open("rb") as src:
        shutil.copyfileobj(src, dest)


os.umask(0o077)
with tempfile.TemporaryDirectory() as directory:
    build(Path(directory))
