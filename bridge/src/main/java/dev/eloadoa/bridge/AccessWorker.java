package dev.eloadoa.bridge;

import org.bukkit.Bukkit;
import org.bukkit.OfflinePlayer;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

final class AccessWorker implements AutoCloseable {
    private static final String ROUTE="/bridge/v1/access";
    private static final Pattern JOB=Pattern.compile("\\{\"kind\":\"job\",\"id\":\"([0-9a-f]{32})\",\"action\":\"(add|remove|check)\",\"uuid\":\"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\",\"expiresAt\":([0-9]{13})\\}");
    private final JavaPlugin plugin;
    private final URI origin;
    private final String secret;
    private final HttpClient http;
    private final ExecutorService io=Executors.newSingleThreadExecutor(r->{Thread t=new Thread(r,"EloadoaAccess");t.setDaemon(true);return t;});
    private final AtomicBoolean busy=new AtomicBoolean();
    private volatile boolean active=true;
    private final BukkitTask task;
    private long lastWarning=0;
    AccessWorker(JavaPlugin plugin,URI origin,String secret,HttpClient http){
        this.plugin=plugin;this.origin=origin;this.secret=secret;this.http=http;
        task=Bukkit.getScheduler().runTaskTimer(plugin,()->{
            if(active&&busy.compareAndSet(false,true))try{io.execute(this::poll);}catch(RejectedExecutionException e){busy.set(false);}
        },20L,60L);
    }
    private String request(String value) throws Exception{
        byte[] body=value.getBytes(StandardCharsets.UTF_8);
        String time=Long.toString(Instant.now().getEpochSecond()),nonce=UUID.randomUUID().toString().replace("-","");
        HttpRequest request=HttpRequest.newBuilder(origin.resolve(ROUTE)).timeout(Duration.ofSeconds(5))
          .header("Content-Type","application/json").header("X-Eloadoa-Timestamp",time).header("X-Eloadoa-Nonce",nonce)
          .header("X-Eloadoa-Signature",BridgeProtocol.sign(secret,ROUTE,time,nonce,body)).POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
        var future=http.sendAsync(request,info->new EloadoaBridge.ShortReply(512));
        HttpResponse<String> response;
        try{response=future.get(6,TimeUnit.SECONDS);}finally{if(!future.isDone())future.cancel(true);}
        String expected=BridgeProtocol.signMethod(secret,"RESPONSE",ROUTE,time,nonce,response.body().getBytes(StandardCharsets.UTF_8));
        String signature=response.headers().firstValue("X-Eloadoa-Response-Signature").orElse("");
        if(response.statusCode()!=200||!signature.matches("[0-9a-f]{64}")||!MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII),signature.getBytes(StandardCharsets.US_ASCII)))throw new java.io.IOException("Access response rejected");
        return response.body();
    }
    record Result(String status,boolean changed){}
    static boolean eligible(UUID uuid){
        return (uuid.version()==4&&uuid.variant()==2)||(uuid.getMostSignificantBits()==0&&uuid.getLeastSignificantBits()!=0);
    }
    private Result apply(String action,UUID uuid,long deadline){
        if(!active||System.currentTimeMillis()>=deadline)return new Result("expired",false);
        if(!eligible(uuid)||!Bukkit.hasWhitelist())return new Result("whitelist_disabled",false);
        try{
            boolean listed=Bukkit.getWhitelistedPlayers().stream().anyMatch(p->p.getUniqueId().equals(uuid));
            if(action.equals("check"))return new Result(listed?"listed":"not_listed",false);
            OfflinePlayer player=Bukkit.getOfflinePlayer(uuid);
            if(player.isOp())return new Result("protected",false);
            if(action.equals("add")&&player.isBanned())return new Result("banned",false);
            boolean wanted=action.equals("add");
            if(listed==wanted)return new Result(listed?"listed":"not_listed",false);
            if(!active||System.currentTimeMillis()>=deadline)return new Result("expired",false);
            player.setWhitelisted(wanted);
            boolean after=Bukkit.getWhitelistedPlayers().stream().anyMatch(p->p.getUniqueId().equals(uuid));
            return after==wanted?new Result(after?"listed":"not_listed",true):new Result("failed",false);
        }catch(RuntimeException e){return new Result("failed",false);}
    }
    private void poll(){
        try{
            String reply=request("{\"kind\":\"poll\"}");
            if(reply.equals("{\"kind\":\"idle\"}"))return;
            var m=JOB.matcher(reply);if(!m.matches())throw new IllegalArgumentException("Invalid access job");
            String id=m.group(1),action=m.group(2);UUID uuid=UUID.fromString(m.group(3));long deadline=Long.parseLong(m.group(4));
            if(!eligible(uuid)||deadline>System.currentTimeMillis()+20000)throw new IllegalArgumentException("Invalid access job");
            CompletableFuture<Result> result=new CompletableFuture<>();
            Bukkit.getScheduler().runTask(plugin,()->result.complete(apply(action,uuid,deadline)));
            Result r=result.get(21,TimeUnit.SECONDS);
            if(active)request("{\"kind\":\"result\",\"id\":\""+id+"\",\"status\":\""+r.status()+"\",\"changed\":"+r.changed()+"}");
        }catch(Exception e){long now=System.currentTimeMillis();if(active&&now-lastWarning>60000){lastWarning=now;plugin.getLogger().warning("Private access bridge unavailable or request not acknowledged; check bot, clock and access secret.");}}
        finally{busy.set(false);}
    }
    public void close(){active=false;task.cancel();io.shutdownNow();}
}
