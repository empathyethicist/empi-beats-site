package com.empibeats.studio.preview;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.SoundPool;
import android.media.midi.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.ArrayList;

public final class StudioActivity extends Activity {
    private static final int NAVY=0xff0a0f1a, PANEL=0xff182a3c, EDGE=0xff304459,
        GOLD=0xffeabc78, BLUE=0xff82d0dc, INK=0xfff2f4f6, MUTED=0xffadc0d0;
    private static final String[] NAMES = {"Kick","Snare","Hat","Clap","Open hat","Rim","Tom","Shaker",
        "Bass 1","Bass 2","Bass 3","Bass 4","Chord 1","Chord 2","Chord 3","Chord 4"};
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Button[] pads = new Button[16], banks = new Button[4];
    private final Runnable[] fade = new Runnable[16];
    private final int[] sounds = new int[64];
    private final PadMidi.Take take = new PadMidi.Take();
    private StudioWindow studio;
    private ScrollView instrument;
    private Button returnButton;
    private int tempo=120;
    private SoundPool pool;
    private int bank, loaded, generation, wanted = -1, learn = -1;
    private boolean foreground, watching, wide, recording, saved;
    private MidiManager manager;
    private MidiDevice device;
    private MidiOutputPort port;
    private SharedPreferences prefs;
    private TextView status, meter, count;
    private Button connect, map, layout, record, save;
    private LinearLayout page;

    int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private TextView label(String s, int size, int color) {
        TextView v = new TextView(this);
        v.setText(s); v.setTextSize(size); v.setTextColor(color);
        v.setPadding(dp(4), dp(5), dp(4), dp(5));
        page.addView(v);
        return v;
    }
    private LinearLayout row() {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setMotionEventSplittingEnabled(true);
        page.addView(r);
        return r;
    }
    private void style(Button v, int color, int text) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color); bg.setCornerRadius(dp(11)); bg.setStroke(dp(1), color==GOLD?GOLD:EDGE);
        v.setBackground(bg); v.setTextColor(text);
    }
    private Button button(LinearLayout r, String s, View.OnClickListener action) {
        Button b = new Button(this);
        b.setAllCaps(false); b.setText(s); b.setTextSize(14); b.setMinWidth(0);
        b.setOnClickListener(action); b.setMinHeight(dp(48)); b.setSoundEffectsEnabled(false);
        style(b,PANEL,INK); b.setPadding(dp(2),dp(6),dp(2),dp(6));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0,-2,1);
        lp.setMargins(dp(3),dp(3),dp(3),dp(3)); r.addView(b,lp);
        return b;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        manager = getSystemService(MidiManager.class);
        FrameLayout shell=new FrameLayout(this);
        shell.setBackgroundColor(NAVY);
        studio=new StudioWindow(this);
        instrument=new ScrollView(this);
        instrument.setBackgroundColor(NAVY);
        instrument.setVisibility(View.GONE);
        shell.addView(studio);
        shell.addView(instrument);
        shell.setOnApplyWindowInsetsListener((v,w)->{
            v.setPadding(w.getSystemWindowInsetLeft(),w.getSystemWindowInsetTop(),
                         w.getSystemWindowInsetRight(),w.getSystemWindowInsetBottom());
            return w;
        });
        page = new LinearLayout(this); page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(13),dp(15),dp(13),dp(24));
        instrument.addView(page); setContentView(shell);
        returnButton=button(row(),"‹  Back to Studio",v->showStudio());
        style(returnButton,NAVY,GOLD);
        label("Beat machine",28,INK).setTypeface(Typeface.DEFAULT_BOLD);
        status = label("Tap the pads or connect a USB MIDI controller.",14,MUTED);
        LinearLayout r = row();
        connect = button(r,"Connect USB",v->{ if(watching) disconnect(); else listen(); });
        style(connect,GOLD,NAVY);
        layout = button(r,"16 pads",v->{
            wide = !wide; layout.setText(wide?"64 pads":"16 pads");
            if (prefs!=null) prefs.edit().putBoolean("wide",wide).apply();
            cancelLearn(); describe();
        });
        map = button(r,"Learn",v->{
            if (port==null) { status.setText("Connect your controller first."); return; }
            if (learn!=-1) { cancelLearn(); describe(); return; }
            learn=-2; map.setText("Cancel"); status.setText("Tap the pad you want to assign.");
        });
        r = row();
        for (int i=0;i<4;i++) {
            int b=i;
            banks[i]=button(r,""+(char)('A'+i),v->selectBank(b));
        }
        selectBank(0);
        meter=label("Loading the kit…",15,BLUE);
        for(int y=3;y>=0;y--) {
            r=row();
            for(int x=0;x<4;x++) {
                int i=y*4+x;
                Button p=pads[i]=button(r,NAMES[i],v->tap(i));
                p.setTextSize(13); p.setMinHeight(dp(69));
                fade[i]=()->style(p,PANEL,i<8?GOLD:INK);
                fade[i].run();
                // Fire on press. Keep a click path for keyboard and accessibility.
                p.setOnTouchListener((v,e)->{
                    if(e.getActionMasked()==MotionEvent.ACTION_DOWN) {
                        v.getParent().requestDisallowInterceptTouchEvent(true);
                        v.performClick();
                    }
                    return true;
                });
            }
        }
        count=label("MIDI stays on this phone. Save before leaving.",13,MUTED);
        r=row();
        record=button(r,"Record MIDI",v->{
            if(recording) stopTake();
            else if(take.size()>0 && !saved) new AlertDialog.Builder(this)
                .setMessage("Replace the unsaved take?").setNegativeButton("Keep",null)
                .setPositiveButton("Replace",(dialog,which)->startTake()).show();
            else startTake();
        });
        save=button(r,"Save .mid",v->saveTake());
        save.setVisibility(View.GONE);
        button(row(),"Reset MIDI mapping",v->{
            if (prefs!=null && port!=null) new AlertDialog.Builder(this)
                .setMessage("Clear learned notes for this controller?")
                .setNegativeButton("Cancel",null).setPositiveButton("Clear",(dialog,which)->{
                    if (prefs!=null) prefs.edit().clear().putBoolean("wide",wide).apply();
                    cancelLearn(); describe();
                }).show();
        });
        studio.load(state==null?entry(getIntent()):StudioRoute.HOME);
        if (state!=null) {
            selectBank(state.getInt("bank",0));
            tempo=state.getInt("tempo",120);
            if(state.getBoolean("instrument")) openPads(tempo);
            long[] events=state.getLongArray("events");
            if(events!=null && events.length>0) {
                take.restore(events,state.getInt("recordedTempo",120)); saved=state.getBoolean("saved"); stopTake();
            }
        }
        AudioAttributes attrs=new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .setFlags(AudioAttributes.FLAG_LOW_LATENCY).build();
        pool=new SoundPool.Builder().setMaxStreams(24).setAudioAttributes(attrs).build();
        pool.setOnLoadCompleteListener((p,id,error)->{
            if(error!=0) meter.setText("Kit failed to load. Reopen the app.");
            else if(++loaded==64) meter.setText("Ready   ·   Tap a pad");
        });
        for(int i=0;i<64;i++) {
            try (AssetFileDescriptor f=getAssets().openFd("kit/"+i+".wav")) {
                sounds[i]=pool.load(f,1);
                if(sounds[i]==0) throw new IOException();
            } catch(IOException e) { meter.setText("Kit unavailable. Reopen the app."); break; }
        }
    }
    private void selectBank(int b) {
        bank=b;
        for(int i=0;i<4;i++) style(banks[i],b==i?GOLD:NAVY,b==i?NAVY:MUTED);
    }
    private void tap(int i) {
        if(learn!=-1 && port!=null) {
            learn=i; status.setText("Hit a controller pad for "+NAMES[i]+(wide?" in A.":".")); return;
        }
        strike(bank*16+i,10,36+bank*16+i,100,System.nanoTime());
    }
    private void strike(int index,int channel,int note,int velocity,long time) {
        if(!foreground || loaded!=64) return;
        float gain=velocity*.39f/127;
        pool.play(sounds[index],gain,gain,1,0,1);
        int i=index%16;
        if(index/16!=bank) selectBank(index/16);
        style(pads[i],BLUE,NAVY); main.removeCallbacks(fade[i]); main.postDelayed(fade[i],115);
        meter.setText(""+(char)('A'+bank)+"   ·   "+NAMES[i]+"   ·   "+note+" / "+velocity);
        if(recording) {
            if(!take.add(time,channel,note,velocity)) stopTake();
            else count.setText(hits());
        }
    }
    private String hits() { return take.size()+(take.size()==1?" hit":" hits"); }
    private final Runnable limit=()->stopTake();
    private void startTake() {
        if(loaded!=64) return;
        take.start(System.nanoTime(),tempo); recording=true; saved=false;
        main.postDelayed(limit,600000);
        save.setVisibility(View.GONE); count.setText("Recording   ·   0 hits");
        record.setText("Stop"); style(record,GOLD,NAVY);
    }
    private void stopTake() {
        recording=false; main.removeCallbacks(limit);
        record.setText(take.size()>0?"New take":"Record MIDI"); style(record,PANEL,INK);
        count.setText(hits()+(saved?"   ·   Saved":""));
        save.setVisibility(take.size()>0?View.VISIBLE:View.GONE);
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putInt("bank",bank); state.putBoolean("saved",saved);
        state.putLongArray("events",take.snapshot());
        state.putInt("tempo",tempo); state.putInt("recordedTempo",take.bpm());
        state.putBoolean("instrument",instrument.getVisibility()==View.VISIBLE);
    }
    private void saveTake() {
        Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("audio/midi")
            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,"EMPI-take.mid");
        try { startActivityForResult(intent,1); }
        catch(android.content.ActivityNotFoundException e) { count.setText("No file picker found."); }
    }
    @Override protected void onActivityResult(int code,int result,Intent data) {
        super.onActivityResult(code,result,data);
        if(studio.handle(code,result,data)) return;
        if(code!=1 || result!=RESULT_OK || data==null || data.getData()==null || take.size()==0) return;
        try(OutputStream out=getContentResolver().openOutputStream(data.getData(),"wt")) {
            if(out==null) throw new IOException();
            out.write(take.export());
        } catch(IOException|RuntimeException e) { count.setText("Couldn’t save. Try another folder."); return; }
        saved=true; count.setText(hits()+"   ·   Saved");
    }
    private String entry(Intent intent) {
        if(!Intent.ACTION_VIEW.equals(intent.getAction())) return StudioRoute.HOME;
        String url=intent.getDataString();
        return StudioRoute.entry(url)?url:StudioRoute.HOME;
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if(!Intent.ACTION_VIEW.equals(intent.getAction()) || !StudioRoute.entry(intent.getDataString())) return;
        String url=entry(intent);
        if(recording) {
            new AlertDialog.Builder(this).setMessage("Stop this MIDI take and open the Studio link?")
                .setNegativeButton("Keep playing",null)
                .setPositiveButton("Open",(dialog,i)->{showStudio();studio.load(url);}).show();
        } else { showStudio();studio.load(url); }
    }
    void openPads(int bpm) {
        if(instrument.getVisibility()==View.VISIBLE) return;
        tempo=bpm;
        // Keep the same WebView attached and visible beneath the instrument so
        // an explicitly started loop keeps playing at its original position.
        studio.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        studio.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        instrument.setVisibility(View.VISIBLE);
        instrument.scrollTo(0,0);
        returnButton.setText("‹  Back to Studio    ·    "+tempo+" BPM");
        returnButton.requestFocus();
    }
    private void showStudio() {
        if(instrument.getVisibility()!=View.VISIBLE) return;
        disconnect();
        instrument.setVisibility(View.GONE);
        studio.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        studio.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
    }
    @Override public void onBackPressed() {
        if(instrument.getVisibility()==View.VISIBLE) showStudio();
        else studio.back();
    }

    private final MidiManager.DeviceCallback changes = new MidiManager.DeviceCallback() {
        @Override public void onDeviceAdded(MidiDeviceInfo info) {
            if(watching && wanted==-1 && usb(info)) discover(false);
        }
        @Override public void onDeviceRemoved(MidiDeviceInfo info) {
            if(watching && info.getId()==wanted) {
                releasePort();
                if(recording) stopTake();
                status.setText("Controller unplugged. Reconnect USB to continue.");
            }
        }
    };
    private boolean usb(MidiDeviceInfo info) {
        return info.getType()==MidiDeviceInfo.TYPE_USB && info.getOutputPortCount()>0;
    }
    private String name(MidiDeviceInfo info) {
        String name=info.getProperties().getString(MidiDeviceInfo.PROPERTY_NAME);
        return name==null || name.trim().isEmpty()?"USB MIDI":name;
    }
    private void listen() {
        if(manager==null) { status.setText("USB MIDI unavailable. Touch pads are ready."); return; }
        try {
            manager.registerDeviceCallback(changes,main);
            watching=true; connect.setText("Disconnect"); discover(true);
        } catch(RuntimeException e) { unavailable(); }
    }
    private String model;
    private void discover(boolean explicit) {
        ArrayList<MidiDeviceInfo> devices=new ArrayList<>();
        for(MidiDeviceInfo info:manager.getDevices()) if(usb(info)) devices.add(info);
        if(devices.isEmpty()) { status.setText("Waiting for USB MIDI. Plug in your controller."); return; }
        if(devices.size()==1 && (explicit || model==null || model.equals(name(devices.get(0))))) {
            open(devices.get(0)); return;
        }
        if(!explicit) {
            disconnect(); status.setText("Tap Connect USB to choose a controller."); return;
        }
        String[] labels=new String[devices.size()];
        for(int i=0;i<labels.length;i++) labels[i]=name(devices.get(i))+"  ·  "+devices.get(i).getId();
        int token=++generation;
        wanted=-2;
        new AlertDialog.Builder(this).setTitle("Choose a controller")
            .setItems(labels,(d,i)->{ if(generation==token && watching) open(devices.get(i)); })
            .setOnCancelListener(d->{ if(generation==token) disconnect(); }).show();
    }
    private void open(MidiDeviceInfo info) {
        int token=++generation;
        wanted=info.getId(); model=name(info);
        status.setText("Connecting to "+model+"…");
        try {
            manager.openDevice(info,opened->{
                if(token!=generation || !foreground || !watching) { closeQuietly(opened); return; }
                if(opened==null) { unavailable(); return; }
                device=opened;
                try {
                    port=device.openOutputPort(0); // Device output is Studio input.
                    if(port==null) { unavailable(); return; }
                    prefs=getSharedPreferences("midi-"+Uri.encode(model),MODE_PRIVATE);
                    wide=prefs.getBoolean("wide",false);
                    layout.setText(wide?"64 pads":"16 pads");
                    PadMidi decoder=new PadMidi((ch,note,v,t)->main.post(()->{
                        if(token==generation && foreground && port!=null) incoming(ch,note,v,t);
                    }));
                    port.connect(new MidiReceiver() {
                        @Override public void onSend(byte[] msg,int off,int len,long timestamp) {
                            long now=System.nanoTime();
                            decoder.read(msg,off,len,timestamp<=0 || timestamp>now ? now : timestamp);
                        }
                    });
                    describe();
                } catch(RuntimeException e) { unavailable(); }
            },main);
        } catch(RuntimeException e) { unavailable(); }
    }
    private void incoming(int ch,int note,int velocity,long t) {
        if(learn>=0) {
            SharedPreferences.Editor edit=prefs.edit();
            for(int n=0;n<128;n++) if(prefs.getInt("n"+n,-1)==learn) edit.remove("n"+n);
            edit.putInt("n"+note,learn).apply();
            cancelLearn(); describe();
        }
        int id=PadMidi.pad(note,prefs.getInt("n"+note,-1),bank,wide);
        if(id>=0) strike(id,ch,note,velocity,t);
        else meter.setText("Note "+note+"   ·   Use Learn to map this pad.");
    }
    private void cancelLearn() { learn=-1; map.setText("Learn"); }
    private void describe() {
        if(port!=null) status.setText(model+(wide?"   ·   Notes 36–99":"   ·   Notes 36–51"));
    }
    private void unavailable() {
        disconnect(); status.setText("USB MIDI unavailable. Check your connection and try again.");
    }
    private void closeQuietly(Closeable c) {
        if(c!=null) try { c.close(); } catch(IOException ignored) {}
    }
    private void releasePort() {
        generation++; wanted=-1; cancelLearn();
        closeQuietly(port); port=null; closeQuietly(device); device=null; prefs=null;
    }
    private void disconnect() {
        if(watching) { watching=false; manager.unregisterDeviceCallback(changes); }
        releasePort(); model=null;
        if(recording) stopTake();
        connect.setText("Connect USB"); status.setText("Tap the pads or connect a USB MIDI controller.");
    }
    @Override protected void onStart() { super.onStart(); foreground=true; studio.resume(); }
    @Override protected void onStop() {
        foreground=false; disconnect(); pool.autoPause(); studio.pause(); super.onStop();
    }
    @Override protected void onDestroy() {
        main.removeCallbacksAndMessages(null); studio.destroy(); pool.release(); super.onDestroy();
    }
}
