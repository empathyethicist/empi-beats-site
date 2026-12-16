package com.empibeats.studio.preview;

import java.io.*;
import java.util.Arrays;

public final class StudioRouteTest {
    public static void main(String[] args) throws Exception {
        String host=StudioRoute.ORIGIN, base=host+"/api/projects/00112233aabbccdd/";
        for(String suffix:new String[]{"/","/studio","/studio/","/asks","/asks/",
            "/studio/?room=abcd","/studio/?view=asks&focus=abcd","/studio/#invite=abc","/studio/#p=abc"}) {
            assert StudioRoute.entry(host+suffix);
            assert StudioRoute.filename(host+suffix)==null;
        }
        assert !StudioRoute.entry("https://empibeats.com/");
        assert StudioRoute.inside("https://empibeats.com/how-it-works/");
        for(String url:new String[]{"https://studio.empibeats.com.evil.test/studio/",host+"@example.com/studio/",
                "http://studio.empibeats.com/","https://evil.test@studio.empibeats.com/studio/",host+":8443/studio/",
                host+"/studio/..",host+"/%73tudio/",host+"\\@example.com/studio/",host+"/account/session",
                host+"/mcp/demo",host+"/founder",host+"/studio/?room=\n","file:///tmp/index.html","content://demo/",
                "javascript:alert(1)",null}) {
            assert !StudioRoute.inside(url) && StudioRoute.filename(url)==null;
        }
        for(String kind:new String[]{"ddex.xml","master.wav","dawproject","stems.zip"}) {
            assert StudioRoute.filename(base+kind)!=null;
            assert !StudioRoute.entry(base+kind);
            assert StudioRoute.filename(base+kind+"?foo")==null;
            assert StudioRoute.filename(base+kind+"#foo")==null;
            assert StudioRoute.filename(base.replace("studio.","other.")+kind)==null;
        }
        assert StudioRoute.filename(base+"downloads")==null;
        assert StudioRoute.filename(host+"/account/android").endsWith(".apk");
        assert StudioRoute.meshPair("100.64.11.2","100.127.11.4");
        for(String bad:new String[]{null,"",host,"0.0.0.0","127.0.0.1","100.64.11.2","100.64.00.3",
            "100.128.2.2","100.62.33.44","100.65.0.300","100.72.12.3:80"}) {
            assert !StudioRoute.meshPair("100.64.11.2",bad);
            assert !StudioRoute.meshPair(bad,"100.64.11.2");
        }
        assert StudioRoute.tempo("pads:74")==74 && StudioRoute.tempo("pads:300")==300;
        for(String invalid:new String[]{"pads:", "pads:4","pads:301","pads:74:","play","pads:-1","pads:undefined",null})
            assert StudioRoute.tempo(invalid)==0;
        byte[] bytes=new byte[200001];
        Arrays.fill(bytes,(byte)5);
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        StudioRoute.copy(new ByteArrayInputStream(bytes),out,bytes.length);
        assert Arrays.equals(out.toByteArray(),bytes);
        for(int n:new int[]{1,bytes.length+1}) {
            try { StudioRoute.copy(new ByteArrayInputStream(bytes),out,n);throw new AssertionError(); }
            catch(IOException ok) {}
        }
        System.out.println("App links, untrusted URLs, export allowlist, streaming integrity and tempo passed");
    }
}
