# EMPI’s Studio for Android · private preview

Version 0.3 opens the same Studio workspace inside Android. Projects, the archive, Taste, Samples, invitations, live progress, the Mixing Room and EMPI’s Listen Room use the installed system WebView. Studio and the external browser have separate account sessions. Open EMPI’s Listen Room once with the existing passkey. A supported WebView and credential provider are required. Founder recovery is a separate, explicitly confirmed browser flow.

Tap **Play pads with this loop** in the Mixing Room or **Beat machine** in More. The native instrument covers the Studio window while the same loop continues. Back closes the instrument and reveals the existing session. If Studio cannot load, use **Play offline pads** or retry. Physical audio latency and WebView behavior still need a phone check.

The native beat machine works offline. Use **Connect USB** with a class-compliant USB MIDI controller. Select a device if prompted. Studio reads its first output port and listens to all channels. In 16-pad mode, notes 36–51 play the selected bank. In 64-pad mode, notes 36–99 select banks A through D. Use **Learn**, tap a pad and play a hardware note to remap it. The app remembers mappings by controller name. A learned pad uses the selected bank in 16-pad mode and bank A in 64-pad mode.

**Record MIDI** captures hits, velocity, input channel and timing for up to ten minutes or 10,000 hits. Stop and **Save .mid** with the system file picker before leaving. Playback sounds are short one-shots. Files preserve the original input notes with short synthetic note-offs, 480 ticks per quarter and the session tempo at opening, rounded to whole BPM (120 offline). The app requests Internet and network state to recognize the enrolled phone’s VPN connection. No microphone or general storage access. It sends no controller commands or clock. USB input closes when the activity stops. Reconnect after returning from another app.

**Files and identity.** The app accepts Studio and Listen Room app links and uses the existing signing identity. Both verified links and passkeys rely on the server’s public Digital Asset Links file. A main-frame message listener restricted to Studio can display pads, bring up the system picker for a known export, or open the share sheet for an invitation. It cannot issue hardware commands. Downloads use the corresponding URL’s session, disallow redirects, check media type and length and stream directly to the file picker destination. The native app and browser keep MIDI local. No controller forwarding or clock synchronization.

**Routing.** Studio always uses the official HTTPS hostname and the platform certificate verifier. With an active VPN carrying the enrolled phone address, a short request to the fixed Studio gateway must pass TLS and return the private route marker. Supported WebViews then route only Studio through the gateway. All other hosts are excluded. The existing tunnel remains the fallback when away, unsupported or disconnected. The app observes connectivity changes without deliberately reloading the page or replaying votes, edits and uploads. An interrupted stream or transfer can still require a retry. Open **More** to see which route served the latest check.

**Boundary.** TLS terminates on the approved Studio gateway. The gateway accepts the enrolled phone and controller only. It connects only to the authenticated Studio front. The private reviewer, Founder recovery and guest MCP never use this route. Do not add an Android certificate exception, stand up a device VPN or change DNS. Keep endpoint values in the private build environment. Android 0.2 remains a compatible tunnel-only fallback.

## Build and check

Use a full JDK 17 or 21, Android API 35, build tools with aapt2, R8 with D8, Python 3 and Node 22. Set ANDROID_JAR to the platform jar, R8_JAR to the compiler jar and BUILD_TOOLS to the tool directory. From the site repository run the following with a fresh private destination outside the checkout.

```sh
# Provide EMPI_MESH_PHONE and EMPI_MESH_BIND from the approved private topology.
export WEBKIT_AAR="$PRIVATE_BUILD/webkit.aar"
curl -fSs https://dl.google.com/dl/android/maven2/androidx/webkit/webkit/1.14.0/webkit-1.14.0.aar -o "$WEBKIT_AAR"
python3 android/build.py "$PRIVATE_BUILD/unsigned.apk"
"$BUILD_TOOLS/aapt2" dump badging "$PRIVATE_BUILD/unsigned.apk"
```

The build pins AndroidX WebKit by digest, includes its license, and tests app link validation, export routing and streamed length checks. It checks the MIDI decoder, banks, recording limits, restored take and exported file against the JVM MIDI reader. It generates all 64 mono 44.1 kHz PCM sounds from the web synthesis functions, tests their peaks and verifies uncompressed assets. Signing is a separate local operation with the authorized preview key. Keep that key and its passphrase on the signing machine. Verify the signed APK before transferring only the package and SHA-256 to the private Studio directory outside both site trees. The account route requires a Founder passkey session. Never add signing material or packages to the web archive, git, or service worker.

## Phone acceptance

1. Open the private preview from Studio, sign in with the Founder passkey, then approve installation in Android. Install over the previous version. Open EMPI’s Listen Room and sign in within Studio. Check that a Studio HTTPS link opens the app, that a selected file saves, and that Android Back closes a sheet first.
2. Play kick and snare together. Connect the controller over USB-C, tap Connect USB and try soft and hard hits, all four banks and a learned note.
3. Record a short take. Unplug during the take and confirm silence, reconnect and check the mapping. Save the take and check channel, velocity and timing in a MIDI editor.
4. With an authorized live take, tap Play loop, open the native pads, play and go back. Check the loop position, return to the Listen Room, disconnect the network and test the offline pads. Compare touch and controller latency on the phone speaker or wired monitoring. Document the host, controller, mode and measured timing before claiming hardware support.

5. With the enrolled VPN active, open More and verify **Private mesh**. Without the VPN verify **Studio tunnel**. Return to the mesh and check again. Confirm that the same user and room are retained and that no action is repeated. A saved file or stream interrupted by network changes must be checked independently.
