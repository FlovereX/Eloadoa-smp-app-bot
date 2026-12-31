package dev.eloadoa.bridge;

import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.math.BigDecimal;
import java.util.*;
import java.util.function.Function;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class BridgeProtocol {
    static final String[] MATERIALS = {"spruce-log","spruce-plank","stone","chain","iron","amethyst","lantern"};
    static final String PREFIX = "eloadoa::foreman-v2::";
    static final int MAX_FILE=16*1024*1024;
    private BridgeProtocol(){}
    static boolean privateIPv4(String address) {
        if(address==null || !address.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) return false;
        int[] n=Arrays.stream(address.split("\\.")).mapToInt(Integer::parseInt).toArray();
        return Arrays.stream(n).allMatch(v->v<=255) && (n[0]==127||n[0]==10||(n[0]==172&&n[1]>=16&&n[1]<=31)||(n[0]==192&&n[1]==168));
    }
    static URI endpoint(String value) {
        URI u=URI.create(value);
        if(!"http".equals(u.getScheme())||!privateIPv4(u.getHost())||u.getPort()<1||u.getPort()>65535||u.getUserInfo()!=null||u.getQuery()!=null||u.getFragment()!=null||
              !(u.getPath().isEmpty()||u.getPath().equals("/"))) throw new IllegalArgumentException("Endpoint must be a private IPv4 HTTP origin with an explicit port.");
        return URI.create("http://"+u.getHost()+":"+u.getPort());
    }
    static String sign(String secret,String route,String timestamp,String nonce,byte[] body) throws Exception {
        return signMethod(secret,"POST",route,timestamp,nonce,body);
    }
    static String signMethod(String secret,String method,String route,String timestamp,String nonce,byte[] body) throws Exception {
        Mac mac=Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
        mac.update((method+"\n"+route+"\n"+timestamp+"\n"+nonce+"\n").getBytes(StandardCharsets.UTF_8));
        return HexFormat.of().formatHex(mac.doFinal(body));
    }
    static String json(String value) {
        StringBuilder s=new StringBuilder("\"");
        for(int i=0;i<value.length();i++){
            char c=value.charAt(i);
            if(c=='"'||c=='\\')s.append('\\').append(c);
            else if(c<32||Character.isSurrogate(c))s.append(String.format("\\u%04x",(int)c));
            else s.append(c);
        }
        return s.append('"').toString();
    }
    static long count(Object n,long min,long max) {
        if(!(n instanceof Number))throw new IllegalArgumentException("Missing numeric value");
        long v=new BigDecimal(n.toString()).longValueExact();
        if(v<min||v>max)throw new IllegalArgumentException("Invalid count");
        return v;
    }
    static String foreman(Function<String,Object> read) {
        long built=count(read.apply(PREFIX+"phase::built"),1,5),unlocked=count(read.apply(PREFIX+"phase::unlocked"),built,5);
        StringJoiner rows=new StringJoiner(",","[","]");
        long targetTotal=0;
        for(String k:MATERIALS){
            long current=count(read.apply(PREFIX+"materials::"+k),0,100000000);
            long target=count(read.apply(PREFIX+"requirements::5::"+k),0,100000000);
            long next=count(read.apply(PREFIX+"requirements::"+Math.min(5,unlocked+1)+"::"+k),0,target);
            targetTotal+=target;
            rows.add("{\"key\":"+json(k)+",\"current\":"+current+",\"target\":"+target+",\"next\":"+next+"}");
        }
        if(targetTotal==0)throw new IllegalArgumentException("Missing final requirements");
        return "{\"built\":"+built+",\"unlocked\":"+unlocked+",\"materials\":"+rows+"}";
    }
    static String guilds(Path file) throws IOException {
        if(Files.notExists(file))return "[]";
        Properties p=new Properties();
        try(InputStream in=Files.newInputStream(file)){
            byte[] bytes=in.readNBytes(MAX_FILE+1);
            if(bytes.length>MAX_FILE)throw new IOException("Guild file too large");
            p.load(new ByteArrayInputStream(bytes));
        }
        if(!Set.of("2","3").contains(p.getProperty("schema","")))throw new IOException("Unsupported guild schema");
        String ids=Objects.requireNonNull(p.getProperty("guilds"));
        Set<UUID> seen=new HashSet<>(),players=new HashSet<>();
        StringJoiner list=new StringJoiner(",","[","]");
        for(String raw:ids.split(",")){
            if(raw.isEmpty())continue;
            UUID id=UUID.fromString(raw);
            if(!seen.add(id)||seen.size()>500)throw new IOException("Invalid guild IDs");
            String prefix="guild."+id+".";
            String name=Objects.requireNonNull(p.getProperty(prefix+"name")),tag=p.getProperty(prefix+"tag","");
            long xp=Long.parseLong(p.getProperty(prefix+"xp"));
            if(!name.matches("[A-Za-z0-9][A-Za-z0-9 _-]{2,23}")||!tag.matches("(?:[A-Z0-9]{2,6})?")||xp<0||xp>612500)throw new IOException("Invalid guild metadata");
            int members=0;
            for(String m:Objects.requireNonNull(p.getProperty(prefix+"members")).split(",")){
                if(m.isEmpty())continue;
                if(!players.add(UUID.fromString(m))||++members>40)throw new IOException("Invalid guild members");
            }
            if(members==0)throw new IOException("Guild has no members");
            list.add("{\"id\":"+json(id.toString())+",\"name\":"+json(name)+",\"tag\":"+json(tag)+",\"xp\":"+xp+",\"members\":"+members+"}");
        }
        return list.toString();
    }
    static String snapshot(long now,int players,String foreman,String guilds){return snapshot(now,players,foreman,guilds,"null");}
    static String snapshot(long now,int players,String foreman,String guilds,String maintenance){return snapshot(now,players,foreman,guilds,maintenance,"null");}
    static String snapshot(long now,int players,String foreman,String guilds,String maintenance,String admissions){
        return "{\"schema\":1,\"server\":\"eloadoa\",\"generatedAt\":"+now+",\"players\":"+players+",\"foreman\":"+foreman+",\"guilds\":"+guilds+",\"maintenance\":"+maintenance+",\"waitAdmissions\":"+admissions+"}";
    }
    static String link(String code,UUID uuid,String name){
        return "{\"code\":"+json(code)+",\"uuid\":"+json(uuid.toString())+",\"name\":"+json(name)+"}";
    }
}
