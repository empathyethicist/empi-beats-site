package com.empibeats.studio.preview;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;

/** One parser per port. Ignore system messages and never send MIDI to hardware. */
final class PadMidi {
    interface Listener { void hit(int channel, int note, int velocity, long time); }
    private final Listener listener;
    private int status;
    private int first = -1;

    PadMidi(Listener listener) { this.listener = listener; }
    synchronized void read(byte[] bytes, int offset, int count, long time) {
        for (int i = offset; i < offset + count; i++) {
            int b = bytes[i] & 255;
            if (b >= 0xf8) continue; // A clock tick can split a note.
            if (b >= 128) {
                status = b < 0xf0 ? b : 0;
                first = -1;
            } else if ((status & 240) == 0x90) {
                if (first < 0) first = b;
                else {
                    int note = first;
                    first = -1;
                    if (b > 0) listener.hit((status & 15) + 1, note, b, time);
                }
            }
        }
    }

    static int pad(int note, int learned, int bank, boolean wide) {
        if (learned >= 0 && learned < 16) return learned + (wide ? 0 : bank * 16);
        int index = note - 36;
        if (index < 0 || index >= (wide ? 64 : 16)) return -1;
        return wide ? index : index + bank * 16;
    }

    // Format 0, 480 ticks per quarter at the selected tempo. Preserve the player's timing,
    // source note and channel. Drum note-offs are synthetic like the web export.
    static final class Take {
        private final ArrayList<Long> events = new ArrayList<>();
        private long start;
        private int tempo=120;
        int bpm() { return tempo; }
        long[] snapshot() {
            long[] copy = new long[events.size()];
            for (int i=0; i<copy.length; i++) copy[i]=events.get(i);
            return copy;
        }
        void restore(long[] copy,int bpm) {
            tempo=bpm;
            events.clear();
            for (long e : copy) events.add(e);
        }
        int size() { return events.size() / 2; }
        void start(long now,int bpm) {
            if(bpm<30 || bpm>300) throw new IllegalArgumentException("Tempo");
            events.clear(); start=now; tempo=bpm;
        }
        boolean add(long time, int channel, int note, int velocity) {
            long nanos = Math.max(0, time - start);
            if (size() >= 10000 || nanos > 600000000000L) return false;
            long tick = Math.round(nanos * 480.0 / (1000.0 * Math.round(60000000.0 / tempo)));
            events.add((tick << 24) | ((143 + channel) << 16) | (note << 8) | velocity);
            events.add(((tick + 60) << 24) | ((127 + channel) << 16) | (note << 8));
            return size() < 10000;
        }
        private static void put(ByteArrayOutputStream out, int... bytes) {
            for (int b : bytes) out.write(b);
        }
        private static void delta(ByteArrayOutputStream out, int n) {
            if (n >= 128) deltaHigh(out, n >> 7);
            out.write(n & 127);
        }
        private static void deltaHigh(ByteArrayOutputStream out, int n) {
            if (n >= 128) deltaHigh(out, n >> 7);
            out.write(128 | (n & 127));
        }
        byte[] export() {
            Collections.sort(events);
            ByteArrayOutputStream track = new ByteArrayOutputStream();
            int micros=(int)Math.round(60000000.0 / tempo);
            put(track, 0, 255, 81, 3, micros>>16, micros>>8, micros);
            int last = 0;
            for (long e : events) {
                int tick = (int)(e >> 24);
                delta(track, tick - last);
                put(track, (int)(e >> 16), (int)(e >> 8), (int)e);
                last = tick;
            }
            put(track, 0, 255, 47, 0);
            int n = track.size();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            put(out, 'M','T','h','d', 0,0,0,6, 0,0, 0,1, 1,224,
                'M','T','r','k', n >> 24, n >> 16, n >> 8, n);
            out.write(track.toByteArray(), 0, n);
            return out.toByteArray();
        }
    }
}
