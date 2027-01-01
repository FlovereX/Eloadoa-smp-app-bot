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
        var id=UUID.fromString("00000000-0000-4000-8000-000000000001");
        check(VerificationProtocol.lookup(id).equals("{\"uuid\":\""+id+"\"}"));
        var linked=VerificationProtocol.decode("{\"kind\":\"linked\"}");
        var unlinked=VerificationProtocol.decode("{\"kind\":\"unlinked\"}");
        check(VerificationProtocol.confirmedSteps(linked)==1);
        check(VerificationProtocol.confirmedSteps(unlinked)==0);
        check(VerificationProtocol.confirmedSteps(VerificationProtocol.Status.CHECKING)==0);
        check(VerificationProtocol.mayTryTransfer(linked,0));
        check(!VerificationProtocol.mayTryTransfer(linked,30001));
        check(!VerificationProtocol.mayTryTransfer(linked,-1));
        check(!VerificationProtocol.mayTryTransfer(unlinked,0));
        check(VerificationProtocol.decode("{\"kind\":\"approved\"}")==VerificationProtocol.Status.UNAVAILABLE);
        check(VerificationProtocol.decode("{\"kind\":\"linked\",\"approved\":true}")==VerificationProtocol.Status.UNAVAILABLE);
        try(var in=new java.io.DataInputStream(new java.io.ByteArrayInputStream(VerificationProtocol.connect()))){
            check(in.readUTF().equals("Connect"));
            check(in.readUTF().equals("eloadoa"));
            check(in.read()==-1);
        }
        check(BridgeProtocol.snapshot(1,3,"null","null").contains("\"maintenance\":null"));
        check(BridgeProtocol.snapshot(1,3,"null","null","{\"mode\":\"locked\",\"deadline\":0}").contains("\"maintenance\":{\"mode\":\"locked\",\"deadline\":0}"));
        for(byte kind=WaitWire.REQUEST;kind<=WaitWire.UNKNOWN;kind++){
            var packet=WaitWire.decode(WaitWire.encode(kind,id));
            check(packet.kind()==kind&&packet.nonce().equals(id));
        }
        reject(()->WaitWire.decode(new byte[17]));reject(()->WaitWire.decode(new byte[19]));
        byte[] invalid=WaitWire.encode(WaitWire.ELIGIBLE,id);invalid[0]=2;
        reject(()->WaitWire.decode(invalid));reject(()->WaitWire.encode((byte)5,id));
        check(BridgeProtocol.snapshot(1,3,"null","null","null","[]").contains("\"waitAdmissions\":[]"));
        check(BridgeProtocol.snapshot(1,3,"null","null").contains("\"waitAdmissions\":null"));
        // 200 chat lines a minute from 20 players, with a bug report and an alert in the middle of it.
        FeedRate busy=new FeedRate(0);int relayed=0;boolean reports=true;
        for(int i=0;i<200;i++){
            if(busy.allow("chat:"+i%20,500,i*300L))relayed++;
            if(i==150)reports=busy.allow("bug:x",120000,i*300L)&&busy.allow("console:alert",5000,i*300L);
        }
        check(relayed==200);check(reports);
        FeedRate flood=new FeedRate(0);int accepted=0;for(int i=0;i<1000;i++)if(flood.allow("chat:"+i,500,1))accepted++;
        check(accepted==FeedRate.CHAT_PER_MINUTE);check(flood.allow("bug:x",120000,1));check(!flood.allow("bug:x",120000,1));
        check(flood.allow("chat:again",500,60001));
        FeedRate one=new FeedRate(0);check(one.allow("chat:a",500,0));check(!one.allow("chat:a",500,499));check(one.allow("chat:a",500,500));
        check(FeedProtocol.safe("hello 🎮",240));
        check(!FeedProtocol.safe("hello\nworld",240));check(!FeedProtocol.safe("§csecret",240));check(!FeedProtocol.safe("x".repeat(241),240));
        check(FeedProtocol.event("bug","Player","Something broke").contains("\"kind\":\"bug\""));
        reject(()->FeedProtocol.event("command","Server","op player"));
        check(FeedProtocol.decode("{\"kind\":\"none\"}")==null);
        var chat=FeedProtocol.decode("{\"kind\":\"message\",\"uuid\":\""+id+"\",\"text\":\""+Base64.getEncoder().encodeToString("hello 🎮".getBytes(StandardCharsets.UTF_8))+"\"}");
        check(chat.player().equals(id)&&chat.text().equals("hello 🎮"));
        reject(()->FeedProtocol.decode("{\"kind\":\"command\",\"text\":\"op player\"}"));
        reject(()->FeedProtocol.decode("{\"kind\":\"message\",\"uuid\":\""+id+"\",\"text\":\"Cg==\"}"));
        var other=UUID.fromString("00000000-0000-4000-8000-000000000002");
        check(PublicChatPolicy.publicAudience(Set.of(id,other),Set.of(id,other),true,true,true));
        check(!PublicChatPolicy.publicAudience(Set.of(id,other),Set.of(id),true,true,true));
        check(!PublicChatPolicy.publicAudience(Set.of(id,other),Set.of(id,other),false,true,true));
        check(!PublicChatPolicy.publicAudience(Set.of(id,other),Set.of(id,other),true,false,true));
        check(!PublicChatPolicy.publicAudience(Set.of(id,other),Set.of(id,other),true,true,false));
        check(PublicChatPolicy.plain(net.kyori.adventure.text.Component.text("Hello ").append(net.kyori.adventure.text.Component.text("world"))).equals("Hello world"));
        check("👨👩👧 hi".equals(PublicChatPolicy.plain(net.kyori.adventure.text.Component.text("👨\u200d👩\u200d👧 hi"))));
        check(PublicChatPolicy.plain(net.kyori.adventure.text.Component.text("hidden\u202etext"))==null);
        check(PublicChatPolicy.plain(net.kyori.adventure.text.Component.text("/gc private"))==null);
        check(PublicChatPolicy.plain(net.kyori.adventure.text.Component.translatable("chat.type.text"))==null);
        check(PublicChatPolicy.plain(net.kyori.adventure.text.Component.text("x".repeat(241)))==null);
        var v2=FeedProtocol.decode("{\"kind\":\"message\",\"uuid\":\""+id+"\",\"text\":\"SGVsbG8=\",\"display\":\"VGVzdA==\"}");
        check(v2.display().equals("Test")&&v2.text().equals("Hello"));
        reject(()->FeedProtocol.decode("{\"kind\":\"message\",\"uuid\":\""+id+"\",\"text\":\"SGVsbG8=\",\"display\":\"Cg==\"}"));
        String entry="{\"kind\":\"message\",\"uuid\":\""+id+"\",\"text\":\"SGVsbG8=\",\"display\":\"VGVzdA==\"}";
        String second=entry.replace(id.toString(),other.toString());
        String prefix="{\"kind\":\"batch\",\"messages\":[",suffix="]}";
        check(FeedProtocol.decodeBatch("{\"kind\":\"none\"}").isEmpty());
        var batch=FeedProtocol.decodeBatch(prefix+entry+","+second+suffix);
        check(batch.size()==2&&batch.get(0).player().equals(id)&&batch.get(1).player().equals(other));
        check(FeedProtocol.decodeBatch(prefix+String.join(",",Collections.nCopies(4,entry))+suffix).size()==4);
        reject(()->FeedProtocol.decodeBatch(prefix+String.join(",",Collections.nCopies(5,entry))+suffix));
        reject(()->FeedProtocol.decodeBatch(prefix+suffix));
        reject(()->FeedProtocol.decodeBatch(prefix+entry+",null"+suffix));
        reject(()->FeedProtocol.decodeBatch(prefix+entry.replace(",\"display\":\"VGVzdA==\"","")+suffix));
        reject(()->FeedProtocol.decodeBatch(prefix+entry+","+second.replace("SGVsbG8=","Cg==")+suffix));
        reject(()->FeedProtocol.decodeBatch(prefix+entry+",{\"kind\":\"command\",\"text\":\"op\"}"+suffix));
        reject(()->FeedProtocol.decodeBatch(prefix+"x".repeat(8192)+suffix));
        String maxText=Base64.getEncoder().encodeToString("漢".repeat(240).getBytes(StandardCharsets.UTF_8));
        String maxName=Base64.getEncoder().encodeToString("漢".repeat(48).getBytes(StandardCharsets.UTF_8));
        String maxEntry=entry.replace("SGVsbG8=",maxText).replace("VGVzdA==",maxName);
        check(FeedProtocol.decodeBatch(prefix+String.join(",",Collections.nCopies(4,maxEntry))+suffix).size()==4);
        System.out.println("Bridge protocol and verification menu protocol tests passed.");
    }
}
