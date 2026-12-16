# EMPI’s Studio for Android · private preview

The native beat machine works offline. Use **Connect USB** with a class-compliant USB MIDI controller. Select a device if prompted. Studio reads its first output port and listens to all channels. In 16-pad mode, notes 36–51 play the selected bank. In 64-pad mode, notes 36–99 select banks A through D. Use **Learn**, tap a pad and play a hardware note to remap it. The app remembers mappings by controller name. A learned pad uses the selected bank in 16-pad mode and bank A in 64-pad mode.

**Record MIDI** captures hits, velocity, input channel and timing for up to ten minutes or 10,000 hits. Stop and **Save .mid** with the system file picker before leaving. Playback sounds are short one-shots. Files preserve the original input notes with short synthetic note-offs, 480 ticks per quarter and a 120 BPM time base. The app has no microphone, storage or network permission. It sends no controller commands or clock. USB input closes when the activity stops. Reconnect after returning from another app.

**Live Studio** and **EMPI Asks** hand off to the browser, which keeps its own passkeys, live sessions and permissions. For playing over a live loop use the web beat machine within Studio on a Web MIDI capable browser. Neither client forwards hardware input to the Performance Node. The native preview is a local instrument. Latency and compatibility still need a test on the target phone and controller.

## Build and check

Use a full JDK 17 or 21, Android API 35, build tools with aapt2, R8 with D8, Python 3 and Node 22. Set ANDROID_JAR to the platform jar, R8_JAR to the compiler jar and BUILD_TOOLS to the tool directory. From the site repository run the following with a fresh private destination outside the checkout.

```sh
python3 android/build.py "$PRIVATE_BUILD/unsigned.apk"
"$BUILD_TOOLS/aapt2" dump badging "$PRIVATE_BUILD/unsigned.apk"
```

The build checks the MIDI decoder, banks, recording limits, restored take and exported file against the JVM MIDI reader. It generates all 64 mono 44.1 kHz PCM sounds from the web synthesis functions, tests their peaks and verifies uncompressed assets. Signing is a separate local operation with the authorized preview key. Keep that key and its passphrase on the signing machine. Verify the signed APK before transferring only the package and SHA-256 to the private Studio directory outside both site trees. The account route requires a Founder passkey session. Never add signing material or packages to the web archive, git, or service worker.

## Phone acceptance

1. Open the private preview from Studio, sign in with the Founder passkey, then approve installation in Android. Launch the app and wait for Ready.
2. Play kick and snare together. Connect the controller over USB-C, tap Connect USB and try soft and hard hits, all four banks and a learned note.
3. Record a short take. Unplug during the take and confirm silence, reconnect and check the mapping. Save the take and check channel, velocity and timing in a MIDI editor.
4. Open Live Studio, confirm the browser session, return to the native app and reconnect. Compare touch and controller latency on the phone speaker or wired monitoring. Document the host, controller, mode and measured timing before claiming hardware support.
