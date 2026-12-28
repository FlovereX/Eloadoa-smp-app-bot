package dev.eloadoa.bridge;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

public final class BridgeTests {
    static void check(boolean b){if(!b)throw new AssertionError();}
    static void reject(Runnable r){try{r.run();throw new AssertionError("Expected failure");}catch(RuntimeException expected){}}
    public static void main(String[] args) throws Exception{
        check(BridgeProtocol.privateIPv4("192.168.1.2"));check(!BridgeProtocol.privateIPv4("172.32.1.1"));
        check(BridgeProtocol.endpoint("http://10.1.2.3:9191").toString().equals("http://10.1.2.3:9191"));
        reject(()->BridgeProtocol.endpoint("http://8.8.8.8:9191"));reject(()->BridgeProtocol.endpoint("http://10.1.2.3:9191/foo"));
        check(BridgeProtocol.sign("a".repeat(64),"/bridge/v1/link","1700000000","b".repeat(32),"{\"test\":\"é\"}".getBytes(StandardCharsets.UTF_8)).equals("786bd1920cd93961b57707a85d4f0b65479a383fc69774423a00a76f525c4d8e"));
        Map<String,Object> f=new HashMap<>();
        f.put(BridgeProtocol.PREFIX+"phase::built",1);f.put(BridgeProtocol.PREFIX+"phase::unlocked",1);
        for(String k:BridgeProtocol.MATERIALS){f.put(BridgeProtocol.PREFIX+"materials::"+k,5L);f.put(BridgeProtocol.PREFIX+"requirements::5::"+k,100L);f.put(BridgeProtocol.PREFIX+"requirements::2::"+k,25L);}
        String json=BridgeProtocol.foreman(f::get);check(json.contains("\"next\":25"));check(json.contains("\"key\":\"lantern\""));
        f.remove(BridgeProtocol.PREFIX+"materials::lantern");reject(()->BridgeProtocol.foreman(f::get));
        Path file=Files.createTempFile("bridge-guilds",".properties");
        try{
            String id="00000000-0000-4000-8000-000000000001",m="00000000-0000-4000-8000-000000000002",k="guild."+id+".";
            Files.writeString(file,"schema=3\nguilds="+id+"\n"+k+"name=Test Guild\n"+k+"tag=TG\n"+k+"xp=5000\n"+k+"members="+m+"\n"+k+"member."+m+".name=PrivateUser\n");
            String data=BridgeProtocol.guilds(file);check(data.contains("\"members\":1"));check(!data.contains(m));check(!data.contains("PrivateUser"));
        }finally{Files.deleteIfExists(file);}
        check(BridgeProtocol.json("\"\\\n").equals("\"\\\"\\\\\\u000a\""));
        System.out.println("Bridge protocol tests passed.");
    }
}
