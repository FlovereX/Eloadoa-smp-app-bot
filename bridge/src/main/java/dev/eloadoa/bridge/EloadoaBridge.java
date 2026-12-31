package dev.eloadoa.bridge;

import org.bukkit.Bukkit;
import org.bukkit.command.*;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.plugin.Plugin;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.Flow;
import java.lang.reflect.Method;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class EloadoaBridge extends JavaPlugin implements Listener {
    private URI endpoint; private String secret;
    private HttpClient http;
    private ThreadPoolExecutor workers;
    private BukkitTask task;
    private long lastAttempt;
    private String lastAttemptMaintenance;
    private volatile String deliveredMaintenance;
    private VerificationMenu menu;
    private AccessWorker access;
    private WaitRelay waitRelay;
    private FeedRelay feeds;
    private boolean autoOpenVerificationMenu;
    private final AtomicBoolean sending=new AtomicBoolean();
    private final Map<UUID,Long> linkCooldown=new HashMap<>();
    private final Set<UUID> pending=new HashSet<>();
    private final Map<String,Long> warnings=new ConcurrentHashMap<>();
    private volatile boolean active;
    private boolean foremanEnabled,guildsEnabled,linkEnabled,verificationOnly;
    @Override public void onEnable(){
        saveDefaultConfig();
        if(!getConfig().getBoolean("enabled")){getLogger().info("Bridge disabled in config.yml; nothing is transmitted.");return;}
        try{
            endpoint=BridgeProtocol.endpoint(getConfig().getString("endpoint",""));
            secret=getConfig().getString("secret","");
            if(!secret.matches("[a-fA-F0-9]{64}"))throw new IllegalArgumentException("A separate 64-character hexadecimal shared secret is required.");
            int interval=getConfig().getInt("interval-seconds",30);
            if(interval<15||interval>60)throw new IllegalArgumentException("Interval must be 15–60 seconds.");
            String mode=getConfig().getString("mode","smp");
            if(!Set.of("smp","verification").contains(mode))throw new IllegalArgumentException("Invalid bridge mode");
            verificationOnly=mode.equals("verification");
            foremanEnabled=getConfig().getBoolean("foreman",true);guildsEnabled=getConfig().getBoolean("guilds",true);linkEnabled=getConfig().getBoolean("linking",false);
            http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).followRedirects(HttpClient.Redirect.NEVER).build();
            workers=new ThreadPoolExecutor(2,2,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(32),r->{Thread t=new Thread(r,"EloadoaBridge-IO");t.setDaemon(true);return t;});
            if(verificationOnly&&!linkEnabled)throw new IllegalArgumentException("Verification mode requires linking");
            active=true;
            if(verificationOnly){
                Bukkit.getPluginManager().registerEvents(this,this);
                autoOpenVerificationMenu=getConfig().getBoolean("verification-menu-open-on-join",true);
                menu=new VerificationMenu(this,workers,this::lookupVerification);
                if(getConfig().getBoolean("maintenance-wait-enabled",true))waitRelay=new WaitRelay(this,workers,this::lookupWait);
                getLogger().info("Verification-only bridge enabled. No snapshots or whitelist access.");
            }else{
                task=Bukkit.getScheduler().runTaskTimer(this,()->capture(interval),40L,40L);
                if(getConfig().getBoolean("feeds.enabled",false))feeds=new FeedRelay(this,this::request);
                if(getConfig().getBoolean("access-enabled",false)){
                    String accessSecret=getConfig().getString("access-secret","");
                    if(!accessSecret.matches("[a-fA-F0-9]{64}")||accessSecret.equalsIgnoreCase(secret))throw new IllegalArgumentException("Separate access secret required");
                    access=new AccessWorker(this,endpoint,accessSecret,http);
                }
                getLogger().info("Private snapshot bridge enabled; staff access "+(access!=null?"enabled":"disabled")+". No remote console.");
            }
        }catch(RuntimeException e){getLogger().severe("Invalid bridge configuration. Check private endpoint, secret, and interval.");getServer().getPluginManager().disablePlugin(this);}
    }
    @EventHandler public void onJoin(PlayerJoinEvent event){
        if(!active||!verificationOnly)return;
        Player player=event.getPlayer();
        player.sendMessage("§6§lELOADOA §f§lNETWORK");
        player.sendMessage("§7Welcome to the verification lobby.");
        player.sendMessage("§e1. §fIn Discord, use /link to receive a private code.");
        player.sendMessage("§e2. §fHere, run /discordlink <code>.");
        player.sendMessage("§e3. §fCheck /linked in Discord. Staff approval is still required.");
        player.sendMessage("§7Linking alone does not grant access to survival. Use /verify to open the menu.");
        if(autoOpenVerificationMenu)Bukkit.getScheduler().runTaskLater(this,()->{
            if(active&&menu!=null&&player.isOnline()&&player.getOpenInventory().getTopInventory().getType()==org.bukkit.event.inventory.InventoryType.CRAFTING)
                menu.open(player);
        },20L);
    }
    private void warn(String key,String message){
        long now=System.currentTimeMillis();
        Long last=warnings.get(key);
        if(last==null||now-last>60000){warnings.put(key,now);getLogger().warning(message);if(feeds!=null)feeds.diagnostic(key);}
    }
    private String foreman(){
        if(!foremanEnabled)return "null";
        Plugin skript=Bukkit.getPluginManager().getPlugin("Skript");
        if(skript==null||!skript.isEnabled())return "null";
        try{
            Method m=Class.forName("ch.njol.skript.variables.Variables",true,skript.getClass().getClassLoader()).getMethod("getVariable",String.class,Event.class,boolean.class);
            return BridgeProtocol.foreman(key->{try{return m.invoke(null,key,null,false);}catch(ReflectiveOperationException e){throw new IllegalStateException(e);}});
        }catch(Exception|LinkageError e){warn("foreman","Foreman variables unavailable; publishing unknown instead of fabricated progress.");return "null";}
    }
    private String maintenance(){
        Plugin core=Bukkit.getPluginManager().getPlugin("EloadoaCore");
        if(core==null||!core.isEnabled())return "null";
        try{
            Object result=core.getClass().getMethod("maintenanceStatus").invoke(core);
            // Only accept the narrow read-only status schema from Core.
            if(result instanceof String value&&(value.equals("null")||
                value.matches("\\{\"mode\":\"(?:open|locked)\",\"deadline\":0\\}")||
                value.matches("\\{\"mode\":\"countdown\",\"deadline\":[0-9]{1,16}\\}")))return value;
        }catch(NoSuchMethodException e){return "null";}
        catch(Exception|LinkageError e){warn("maintenance","Core maintenance status unavailable.");}
        return "null";
    }
    private String waitAdmissions(){
        if(!getConfig().getBoolean("maintenance-wait-enabled",true)||!Bukkit.hasWhitelist())return "null";
        try{
            var list=Bukkit.getWhitelistedPlayers();
            if(list.size()>2000){warn("wait","Whitelist too large for maintenance waiting cache; reporting unknown.");return "null";}
            var ids=new TreeSet<String>();
            for(var player:list)if(!player.isBanned())ids.add(player.getUniqueId().toString());
            StringJoiner out=new StringJoiner(",","[","]");
            for(String id:ids)out.add(BridgeProtocol.json(id));
            return out.toString();
        }catch(RuntimeException|LinkageError error){warn("wait","Whitelist snapshot unavailable; reporting unknown.");return "null";}
    }
    private void capture(int interval){
        if(!active||sending.get())return;
        long now=System.currentTimeMillis(),mono=System.nanoTime()/1_000_000L;
        String maintenance=maintenance();
        boolean changed=!Objects.equals(maintenance,deliveredMaintenance);
        boolean newAttempt=!Objects.equals(maintenance,lastAttemptMaintenance);
        if(!newAttempt&&mono-lastAttempt<(changed?5000:interval*1000L))return;
        if(!sending.compareAndSet(false,true))return;
        lastAttempt=mono;lastAttemptMaintenance=maintenance;
        int players=Bukkit.getOnlinePlayers().size();
        String foreman=foreman();
        String admissions=waitAdmissions();
        Plugin guilds=guildsEnabled?Bukkit.getPluginManager().getPlugin("EloadoaGuilds"):null;
        Path file=guilds!=null&&guilds.isEnabled()?guilds.getDataFolder().toPath().resolve("guilds.properties"):null;
        try{
            workers.execute(()->{
                try{
                    String data="null";
                    if(file!=null)try{data=BridgeProtocol.guilds(file);}catch(Exception e){warn("guilds","Guild data unavailable; check schema and plugin storage.");}
                    if(!request("/bridge/v1/snapshot",BridgeProtocol.snapshot(now,players,foreman,data,maintenance,admissions)).equals("{\"kind\":\"ok\"}"))
                        warn("snapshot","Snapshot rejected by Discord bridge.");
                    else deliveredMaintenance=maintenance;
                }catch(Exception e){warn("network","Cannot deliver snapshot; check bot endpoint, private firewall, clock and shared secret.");}
                finally{sending.set(false);}
            });
        }catch(RejectedExecutionException e){sending.set(false);}
    }
    private String request(String route,String value) throws Exception{
        byte[] body=value.getBytes(StandardCharsets.UTF_8);
        String time=Long.toString(Instant.now().getEpochSecond()),nonce=UUID.randomUUID().toString().replace("-","");
        HttpRequest req=HttpRequest.newBuilder(endpoint.resolve(route)).timeout(Duration.ofSeconds(8))
          .header("Content-Type","application/json").header("X-Eloadoa-Timestamp",time).header("X-Eloadoa-Nonce",nonce)
          .header("X-Eloadoa-Signature",BridgeProtocol.sign(secret,route,time,nonce,body)).POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
        // Only chat can return a bounded batch; every other route keeps its short reply cap.
        int limit=route.equals("/bridge/v1/chat-poll")?FeedProtocol.CHAT_REPLY_LIMIT:128;
        var future=http.sendAsync(req,info -> new ShortReply(limit));
        HttpResponse<String> response;
        try{response=future.get(9,TimeUnit.SECONDS);}
        finally{if(!future.isDone())future.cancel(true);}
        if(response.statusCode()!=200||response.body().length()>limit)throw new java.io.IOException("Invalid reply");
        if(Set.of("/bridge/v1/wait-eligibility","/bridge/v1/chat-poll","/bridge/v1/event").contains(route)){
            String expected=BridgeProtocol.signMethod(secret,"RESPONSE",route,time,nonce,response.body().getBytes(StandardCharsets.UTF_8));
            String signature=response.headers().firstValue("X-Eloadoa-Response-Signature").orElse("");
            if(!signature.matches("[0-9a-f]{64}")||!java.security.MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII),signature.getBytes(StandardCharsets.US_ASCII)))
                throw new java.io.IOException("Wait response signature invalid");
        }
        return response.body();
    }
    static final class ShortReply implements HttpResponse.BodySubscriber<String> {
        private final CompletableFuture<String> result=new CompletableFuture<>();
        private final ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        private Flow.Subscription subscription;
        private final int limit;
        ShortReply(){this(128);}
        ShortReply(int limit){this.limit=limit;}
        public CompletionStage<String> getBody(){return result;}
        public void onSubscribe(Flow.Subscription s){subscription=s;s.request(1);}
        public void onNext(List<ByteBuffer> buffers){
            for(ByteBuffer b:buffers){
                if(b.remaining()>limit-bytes.size()){subscription.cancel();result.completeExceptionally(new java.io.IOException("Oversized reply"));return;}
                byte[] chunk=new byte[b.remaining()];b.get(chunk);bytes.writeBytes(chunk);
            }
            subscription.request(1);
        }
        public void onError(Throwable error){result.completeExceptionally(error);}
        public void onComplete(){result.complete(bytes.toString(StandardCharsets.UTF_8));}
    }
    private byte lookupWait(UUID id){
        try{return switch(request("/bridge/v1/wait-eligibility",VerificationProtocol.lookup(id))){
            case "{\"kind\":\"eligible\"}" -> WaitWire.ELIGIBLE;
            case "{\"kind\":\"not_listed\"}" -> WaitWire.NOT_LISTED;
            default -> WaitWire.UNKNOWN;
        };}catch(Exception e){return WaitWire.UNKNOWN;}
    }
    private VerificationProtocol.Status lookupVerification(UUID id){
        try{return VerificationProtocol.decode(request("/bridge/v1/verify-status",VerificationProtocol.lookup(id)));}
        catch(Exception e){return VerificationProtocol.Status.UNAVAILABLE;}
    }
    @Override public boolean onCommand(CommandSender sender,Command command,String label,String[] args){
        if(Set.of("dchat","bug","bridgefeed").contains(command.getName())){
            if(!active||feeds==null){sender.sendMessage("SMP community feeds are disabled.");return true;}
            return feeds.command(sender,command.getName(),args);
        }
        if(!(sender instanceof Player player)){sender.sendMessage("This command requires an authenticated Minecraft player.");return true;}
        if(command.getName().equalsIgnoreCase("verify")){
            if(!active||menu==null){player.sendMessage("The verification menu is only available in the verification lobby.");return true;}
            menu.open(player);return true;
        }
        if(!active||!linkEnabled){player.sendMessage("Discord linking is not available right now.");return true;}
        if(args.length!=1||!args[0].matches("[a-fA-F0-9]{12}")){player.sendMessage("Use /link in Discord, then /discordlink <code> in Minecraft.");return true;}
        UUID id=player.getUniqueId();String name=player.getName(),code=args[0];
        long now=System.currentTimeMillis();
        linkCooldown.entrySet().removeIf(e->e.getValue()<=now);
        if(pending.contains(id)||linkCooldown.containsKey(id)){player.sendMessage("Please wait before trying another link.");return true;}
        linkCooldown.put(id,now+10000);pending.add(id);
        try{workers.execute(()->{
            String message;
            try{
                message=switch(request(verificationOnly?"/bridge/v1/verify-link":"/bridge/v1/link",BridgeProtocol.link(code,id,name))){
                    case "{\"kind\":\"success\"}" -> "Discord account linked. This does not change whitelist access. Use /verify in the verification lobby.";
                    case "{\"kind\":\"linked\"}" -> "This Minecraft or Discord account is already linked.";
                    case "{\"kind\":\"rate\"}" -> "Too many attempts. Please wait.";
                    case "{\"kind\":\"invalid\"}" -> "Invalid or expired code. Request a new code in Discord.";
                    default -> "Link could not be confirmed. Try /linked in Discord.";
                };
            }catch(Exception e){message="Link could not be confirmed. Try /linked in Discord before retrying.";}
            String result=message;
            if(active)try{Bukkit.getScheduler().runTask(this,()->{pending.remove(id);Player p=Bukkit.getPlayer(id);if(p!=null){p.sendMessage(result);if(menu!=null&&result.startsWith("Discord account linked."))menu.linked(p);}});}catch(RuntimeException ignored){}
        });}catch(RejectedExecutionException e){pending.remove(id);player.sendMessage("Link service busy. Try again later.");}
        return true;
    }
    @Override public void onDisable(){active=false;if(feeds!=null)feeds.close();if(waitRelay!=null)waitRelay.close();if(access!=null)access.close();if(menu!=null)menu.close();if(task!=null)task.cancel();if(workers!=null)workers.shutdownNow();pending.clear();linkCooldown.clear();}
}
