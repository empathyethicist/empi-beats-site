# EMPI Link bridge

Ableton Link for the EMPI Studio Engine. Browsers cannot join a Link session (it discovers peers by
LAN multicast), so this small service runs beside them — on the performance node, or the machine
the Studio is open on — and relays the session's beat, tempo, phase and start/stop over a WebSocket.

    python3 -m venv ~/.venvs/empi-link && ~/.venvs/empi-link/bin/pip install -r bridge/requirements.txt
    ~/.venvs/empi-link/bin/python bridge/link_bridge.py            # ws://127.0.0.1:20809

In the Studio: `const link = await engine.link()` follows the session (another musician's DAW sets
the tempo; the transport stays phase-locked, re-aligning past 30 ms); `link.setTempo(104)` and
`link.play(true)` lead it. Licence: GPL-3.0-or-later via aalink and Ableton Link (compatible with
the AGPL-3.0 Studio).
