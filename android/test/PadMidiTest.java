package com.empibeats.studio.preview;

import javax.sound.midi.*;
import java.io.*;
import java.util.*;

public final class PadMidiTest {
    public static void main(String[] args) throws Exception {
        ArrayList<String> played = new ArrayList<>();
        PadMidi.Take take=new PadMidi.Take();
        take.start(1_000_000L,120);
        PadMidi parser = new PadMidi((ch,n,v,t)->{
            played.add(ch+"/"+n+"/"+v);
            take.add(t,ch,n,v);
        });
        parser.read(new byte[]{0,(byte)0x99,36,120},1,2,1_000_000);
        parser.read(new byte[]{(byte)0xf8,100,38,0},0,4,1_000_000);
        parser.read(new byte[]{41,67,(byte)0x89,36,120,(byte)0xb0,60,70},0,8,501_000_000);
        parser.read(new byte[]{(byte)0x9f,42,80,(byte)0xf0,60,77,(byte)0xf7,66,45},0,9,2_001_000_000);
        assert played.equals(Arrays.asList("10/36/100","10/41/67","16/42/80"));
        assert PadMidi.pad(36,-1,1,false)==16;
        assert PadMidi.pad(61,3,2,false)==35;
        assert PadMidi.pad(52,-1,0,false)==-1;
        assert PadMidi.pad(35,-1,0,true)==-1;
        assert PadMidi.pad(99,-1,0,true)==63;
        assert PadMidi.pad(100,-1,0,true)==-1;
        PadMidi.Take resumed=new PadMidi.Take();
        resumed.restore(take.snapshot(),take.bpm());
        assert Arrays.equals(take.export(),resumed.export());
        Sequence seq=MidiSystem.getSequence(new ByteArrayInputStream(resumed.export()));
        assert seq.getResolution()==480;
        Track track=seq.getTracks()[0];
        assert track.size()==8;
        int hits=0;
        for(int i=0;i<track.size();i++) {
            MidiEvent e=track.get(i);
            if(e.getMessage() instanceof ShortMessage m && m.getCommand()==ShortMessage.NOTE_ON) {
                assert played.get(hits).equals((1+m.getChannel())+"/"+m.getData1()+"/"+m.getData2());
                assert e.getTick()==new int[]{0,480,1920}[hits++];
            }
        }
        assert hits==3;
        take.start(0,74);
        take.add(810810000L,10,42,111);
        resumed.restore(take.snapshot(),take.bpm());
        Sequence slow=MidiSystem.getSequence(new ByteArrayInputStream(resumed.export()));
        assert slow.getTracks()[0].get(1).getTick()==480;
        assert Math.abs(slow.getMicrosecondLength()-912161)<4;
        take.start(0,120);
        assert !take.add(601_000_000_000L,1,64,60) && take.size()==0;
        for(int i=0;i<10001;i++) take.add(i*1000000L,1,64,60);
        assert take.size()==10000;
        System.out.println("MIDI parser, banks, mapping, interrupted take, SMF round trip and limits passed");
    }
}
