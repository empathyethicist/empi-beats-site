package com.empibeats.studio.preview;

import java.io.*;
import java.net.URI;
import java.util.regex.Pattern;

/** No raw file paths, embedded credentials, alternate ports or arbitrary app links. */
final class StudioRoute {
    static final String ORIGIN="https://studio.empibeats.com";
    static final String HOME=ORIGIN+"/studio/";
    private static final Pattern ENTRIES=Pattern.compile("/|/studio/?|/asks/?");
    private static final Pattern EXPORT=Pattern.compile("/api/projects/[a-f0-9]{16}/(master\\.wav|stems\\.zip|dawproject|ddex\\.xml)");
    private StudioRoute() {}

    private static URI parse(String text) {
        if (text==null || text.length()>4096 || text.indexOf('\\')>=0) return null;
        try {
            URI u=URI.create(text);
            if (!"https".equals(u.getScheme()) || u.getRawAuthority()==null) return null;
            return u;
        } catch(IllegalArgumentException ex) { return null; }
    }
    private static boolean studio(URI u) {
        return u!=null && "studio.empibeats.com".equals(u.getRawAuthority());
    }
    static boolean entry(String text) {
        URI u=parse(text);
        return studio(u) && ENTRIES.matcher(u.getRawPath()).matches();
    }
    static boolean inside(String text) {
        URI u=parse(text);
        return entry(text) || (u!=null && "empibeats.com".equals(u.getRawAuthority()));
    }
    static String filename(String text) {
        URI u=parse(text);
        if (!studio(u) || u.getRawQuery()!=null || u.getRawFragment()!=null) return null;
        String path=u.getRawPath();
        if (path.equals("/account/android")) return "EMPI-Studio.apk";
        if (!EXPORT.matcher(path).matches()) return null;
        String[] p=path.split("/");
        return "EMPI-"+p[3]+(p[4].equals("dawproject")?".dawproject":"-"+p[4]);
    }
    static String type(String name) {
        if (name.endsWith(".apk")) return "application/vnd.android.package-archive";
        if (name.endsWith(".xml")) return "application/xml";
        if (name.endsWith(".wav")) return "audio/wav";
        return "application/zip";
    }
    static long copy(InputStream input,OutputStream output,long expected) throws IOException {
        byte[] buffer=new byte[65536];
        long count=0;
        for (int n;(n=input.read(buffer))!=-1;) {
            if(Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            count+=n;
            if(expected>=0 && count>expected) throw new IOException();
            output.write(buffer,0,n);
        }
        if(count==0 || (expected>=0 && expected!=count)) throw new IOException();
        return count;
    }
    private static boolean mesh(String ip) {
        if(ip==null || !ip.matches("100[.][0-9]{2,3}[.][0-9]{1,3}[.][0-9]{1,3}")) return false;
        String[] parts=ip.split("[.]");
        for(String v:parts) if((v.length()>1 && v.charAt(0)=='0') || Integer.parseInt(v)>255) return false;
        int second=Integer.parseInt(parts[1]);
        return second>=64 && second<128;
    }
    static boolean meshPair(String own,String gateway) {
        return mesh(own) && mesh(gateway) && !own.equals(gateway);
    }
    static int tempo(String message) {
        if (message==null || !message.matches("pads:[0-9]{2,3}")) return 0;
        int n=Integer.parseInt(message.substring(5));
        return n>=30 && n<=300?n:0;
    }
}
