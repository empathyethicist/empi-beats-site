#!/usr/bin/env python3
"""EMPI Link bridge: Ableton Link (beat, tempo, phase, start/stop) relayed to the EMPI Studio Engine.

Browsers cannot join a Link session (it discovers peers by LAN multicast), so this runs beside
them — on the performance node, or the machine the Studio is open on — and relays the session over
a WebSocket. The Studio follows the session (another musician's DAW sets the tempo) or leads it
(EMPI sets the tempo and start/stop). Licence: GPL-3.0-or-later via aalink / Ableton Link,
compatible with the AGPL-3.0 Studio.

    python3 link_bridge.py [--host 127.0.0.1] [--port 20809] [--bpm 120] [--rate 30]

Messages to the Studio (JSON, --rate per second):
    {"type": "link", "tempo", "beat", "phase", "quantum", "peers", "playing", "time"}
Messages from the Studio:
    {"type": "tempo", "bpm": 98}        set the session tempo (EMPI leads)
    {"type": "play", "on": true}        start / stop the session (start/stop sync)
"""
import argparse, asyncio, json

from aalink import Link
import websockets


async def main(args):
    link = Link(args.bpm)
    link.quantum = 4
    link.enabled = True
    link.start_stop_sync_enabled = True
    clients = set()

    def state():
        return {"type": "link", "tempo": round(link.tempo, 4), "beat": link.beat, "phase": link.phase, "quantum": link.quantum,
                "peers": link.num_peers, "playing": link.playing, "time": link.time.total_seconds()}

    async def serve(ws):
        clients.add(ws)
        try:
            await ws.send(json.dumps(state()))
            async for raw in ws:
                try:
                    m = json.loads(raw)
                except ValueError:
                    continue
                if m.get("type") == "tempo" and 20 <= float(m.get("bpm", 0)) <= 999:
                    link.tempo = float(m["bpm"])
                elif m.get("type") == "play":
                    link.playing = bool(m.get("on"))
        finally:
            clients.discard(ws)

    async def broadcast():
        while True:
            if clients:
                msg = json.dumps(state())
                await asyncio.gather(*(c.send(msg) for c in list(clients)), return_exceptions=True)
            await asyncio.sleep(1 / args.rate)

    async with websockets.serve(serve, args.host, args.port):
        print(json.dumps({"bridge": f"ws://{args.host}:{args.port}", "tempo": link.tempo}), flush=True)
        await broadcast()


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=20809)
    p.add_argument("--bpm", type=float, default=120)
    p.add_argument("--rate", type=float, default=30)
    asyncio.run(main(p.parse_args()))
