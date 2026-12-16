"""Build and test an unsigned preview outside the source tree. No signing credentials."""
import hashlib
import ipaddress
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_STORED

root = Path(__file__).resolve().parent
api = Path(os.environ["ANDROID_JAR"]).resolve(strict=True)
webkit = Path(os.environ["WEBKIT_AAR"]).resolve(strict=True)
webkit_sha = "265604786ea1c9679e3f860f7f13072375c141f46db9092ed8ef5ecd599a516d"
if hashlib.sha256(webkit.read_bytes()).hexdigest() != webkit_sha:
    raise SystemExit("Expected AndroidX WebKit 1.14.0")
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
    addresses = [ipaddress.IPv4Address(os.environ[key]) for key in ("EMPI_MESH_PHONE", "EMPI_MESH_BIND")]
    if len(set(addresses)) != 2 or not all(ip in ipaddress.ip_network("100.64.0.0/10") for ip in addresses):
        raise SystemExit("Expected distinct phone and node mesh addresses")
    (tmp / "assets/mesh.txt").write_text("".join(f"{ip}\n" for ip in addresses))
    with ZipFile(webkit) as aar:
        (tmp / "webkit.jar").write_bytes(aar.read("classes.jar"))
        license_name = "META-INF/androidx/webkit/webkit/LICENSE.txt"
        (tmp / "assets/androidx-webkit-LICENSE.txt").write_bytes(aar.read(license_name))
    javac = ["java", "--module", "jdk.compiler/com.sun.tools.javac.Main", "--release", "17"]
    run(*javac, "-d", tmp / "tests", "src/PadMidi.java", "src/StudioRoute.java", "test/PadMidiTest.java", "test/StudioRouteTest.java")
    run("java", "-ea", "-cp", tmp / "tests", "com.empibeats.studio.preview.PadMidiTest")
    run("java", "-ea", "-cp", tmp / "tests", "com.empibeats.studio.preview.StudioRouteTest")
    run(*javac, "-classpath", os.pathsep.join([str(api), str(tmp / "webkit.jar")]), "-d", tmp / "classes", *sorted((root / "src").glob("*.java")))
    with ZipFile(tmp / "classes.jar", "w") as jar:
        for path in sorted((tmp / "classes").rglob("*.class")):
            jar.write(path, path.relative_to(tmp / "classes"))
    run("java", "-Xmx512m", "-cp", d8, "com.android.tools.r8.D8", "--lib", api,
        "--min-api", "26", "--output", tmp / "dex", tmp / "classes.jar", tmp / "webkit.jar")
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
