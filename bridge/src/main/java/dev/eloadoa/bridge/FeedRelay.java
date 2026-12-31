package dev.eloadoa.bridge;

import net.kyori.adventure.text.Component;
import io.papermc.paper.event.player.ChatEvent;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.*;
import org.bukkit.command.*;
import org.bukkit.entity.Player;
import org.bukkit.event.*;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerAdvancementDoneEvent;
import org.bukkit.event.server.ServerLoadEvent;
import org.bukkit.plugin.Plugin;
import org.bukkit.scheduler.BukkitTask;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** SMP-only, explicit public chat and narrow event summaries. Never consumes console logs or player private messages. */
final class FeedRelay implements Listener,AutoCloseable {
    @FunctionalInterface interface Request{String send(String route,String data)throws Exception;}
    private final EloadoaBridge plugin;
    private final Request request;
    private final Set<String> worlds,enabled=new HashSet<>();
    private final ThreadPoolExecutor worker=new ThreadPoolExecutor(1,1,0L,TimeUnit.SECONDS,new ArrayBlockingQueue<>(24),r->{Thread t=new Thread(r,"EloadoaBridge-Feeds");t.setDaemon(true);return t;});
    private final Map<String,Long> cooldowns=new HashMap<>();
    private final ExecutorService pollWorker=Executors.newSingleThreadExecutor(r->{Thread t=new Thread(r,"EloadoaBridge-ChatPoll");t.setDaemon(true);return t;});
    private final OfflineChatPermission offlinePermission;
    private final AtomicBoolean polling=new AtomicBoolean();
    private BukkitTask pollTask;
    private volatile boolean active=true;
    private long rateWindow=System.nanoTime()/1_000_000L;private int rateCount;
    FeedRelay(EloadoaBridge plugin,Request request){
        this.plugin=plugin;this.request=request;
        worlds=Set.copyOf(plugin.getConfig().getStringList("feeds.worlds"));
        for(String k:FeedProtocol.KINDS)if(plugin.getConfig().getBoolean("feeds."+k,false))enabled.add(k);
        offlinePermission=new OfflineChatPermission();
        Bukkit.getPluginManager().registerEvents(this,plugin);
        if(enabled.contains("chat")&&plugin.getConfig().getBoolean("feeds.mirror-public-chat",false))
            Bukkit.getPluginManager().registerEvent(ChatEvent.class,this,EventPriority.MONITOR,(listener,event)->publicChat((ChatEvent)event),plugin,true);
        if(enabled.contains("chat"))pollTask=Bukkit.getScheduler().runTaskTimer(plugin,this::poll,20L,20L);
    }
    private boolean inWorld(Player p){return p!=null&&p.isOnline()&&worlds.contains(p.getWorld().getName());}
    private boolean canChat(Player p){
        if(!inWorld(p)||!Bukkit.hasWhitelist()||!p.isWhitelisted()||p.isBanned()||!p.hasPermission("eloadoabridge.chat"))return false;
        return unmuted(p.getUniqueId());
    }
    private boolean unmuted(UUID uuid){
        // Eloadoa uses EssentialsX for mutes. Refuse rather than bypass moderation if its API cannot be checked.
        Plugin ess=Bukkit.getPluginManager().getPlugin("Essentials");
        if(ess==null||!ess.isEnabled())return false;
        try{
            Object user=ess.getClass().getMethod("getUser",UUID.class).invoke(ess,uuid);
            return user!=null&&Boolean.FALSE.equals(user.getClass().getMethod("isMuted").invoke(user));
        }catch(ReflectiveOperationException|RuntimeException|LinkageError error){return false;}
    }
    /** Only normal Paper public-chat events. Private commands and direct sends never enter here. */
    private void publicChat(ChatEvent e){
            Player sender=e.getPlayer();
            if(!active||e.isCancelled()||!canChat(sender))return;
            Set<UUID> online=new HashSet<>(),viewers=new HashSet<>();
            boolean visible=true,console=false,known=true;
            for(Player p:Bukkit.getOnlinePlayers()){online.add(p.getUniqueId());visible&=p.canSee(sender);}
            for(var audience:e.viewers()){
                if(audience instanceof Player p)viewers.add(p.getUniqueId());
                else if(audience.equals(Bukkit.getConsoleSender()))console=true;
                else known=false;
            }
            if(!PublicChatPolicy.publicAudience(online,viewers,console,known,visible))return;
            String body=PublicChatPolicy.plain(e.message());
            if(body!=null&&rate("chat:"+sender.getUniqueId(),1500))submit("chat",sender.getName(),body,null);
    }
    private void deliverDiscord(FeedProtocol.Chat chat,boolean offlineAllowed){
        if(!active||!Bukkit.hasWhitelist())return;
        // Consult the current authoritative list, not the bot's role or a cached snapshot.
        OfflinePlayer account=Bukkit.getWhitelistedPlayers().stream()
            .filter(p->p.getUniqueId().equals(chat.player())).findFirst().orElse(null);
        if(account==null||account.isBanned()||!account.hasPlayedBefore()||account.getName()==null||!unmuted(chat.player()))return;
        Player online=Bukkit.getPlayer(chat.player());
        if(online!=null){
            if(!online.hasPermission("eloadoabridge.chat")||online.isBanned())return;
        }else if(!offlineAllowed||chat.display()==null)return;
        String name=account.getName();
        if(!FeedProtocol.safe(name,33))return;
        String display=chat.display()==null?name:chat.display()+" (MC: "+name+")";
        Component line=Component.text("[Discord] ",NamedTextColor.AQUA)
            .append(Component.text(display+": ",NamedTextColor.WHITE)).append(Component.text(chat.text(),NamedTextColor.GRAY));
        for(Player recipient:Bukkit.getOnlinePlayers())if(inWorld(recipient)&&(online==null||recipient.canSee(online)))recipient.sendMessage(line);
    }
    private void tell(Player p,String text){p.sendMessage(Component.text(text,NamedTextColor.GRAY));}
    private void broadcast(Player author,String body,boolean fromDiscord){
        Component value=Component.text(fromDiscord?"[Discord] ":"[Network chat] ",NamedTextColor.AQUA)
            .append(Component.text(author.getName()+": ",NamedTextColor.WHITE)).append(Component.text(body,NamedTextColor.GRAY));
        for(Player recipient:Bukkit.getOnlinePlayers())if(inWorld(recipient)&&recipient.canSee(author))recipient.sendMessage(value);
    }
    private boolean rate(String key,long delay){
        long now=System.nanoTime()/1_000_000L;
        cooldowns.entrySet().removeIf(e->e.getValue()<=now);
        if(cooldowns.size()>=1000||cooldowns.containsKey(key))return false;
        if(now-rateWindow>=60000){rateWindow=now;rateCount=0;}
        if(rateCount>=100)return false;
        rateCount++;cooldowns.put(key,now+delay);return true;
    }
    private boolean submit(String kind,String name,String value,java.util.function.Consumer<String> ack){
        if(!active||!enabled.contains(kind))return false;
        final String body;
        try{body=FeedProtocol.event(kind,name,value);}catch(IllegalArgumentException ex){return false;}
        final long queuedAt=System.nanoTime();
        try{
            worker.execute(()->{
                String response;
                if(kind.equals("chat")&&System.nanoTime()-queuedAt>TimeUnit.SECONDS.toNanos(10)){
                    if(ack!=null&&active)Bukkit.getScheduler().runTask(plugin,()->ack.accept("{\"kind\":\"uncertain\"}"));
                    return;
                }
                try{response=request.send("/bridge/v1/event",body);}catch(Exception e){response="{\"kind\":\"uncertain\"}";}
                if(ack!=null&&active){
                    String result=response;
                    try{Bukkit.getScheduler().runTask(plugin,()->{if(active)ack.accept(result);});}catch(RuntimeException ignored){}
                }
            });
            return true;
        }catch(RejectedExecutionException e){return false;}
    }
    boolean command(CommandSender sender,String command,String[] args){
        if(command.equals("bridgefeed")){
            // Server console or trusted plugin/console adapter, no inbound Discord command execution.
            if(!(sender instanceof ConsoleCommandSender)||args.length<2||!Set.of("auction","alert","lifecycle").contains(args[0])){
                sender.sendMessage("Console usage: bridgefeed <auction|alert|lifecycle> <safe summary>");return true;
            }
            String kind=args[0],value=String.join(" ",Arrays.copyOfRange(args,1,args.length)).strip();
            if(!rate("console:"+kind,5000)||!submit(kind,"Server",value,null))sender.sendMessage("Community feed disabled, invalid or busy; nothing queued.");
            else sender.sendMessage("Community feed queued; delivery is not yet confirmed.");
            return true;
        }
        if(!(sender instanceof Player p)||!inWorld(p)){sender.sendMessage("This command is available in SMP survival worlds only.");return true;}
        boolean chat=command.equals("dchat");
        String kind=chat?"chat":"bug",value=String.join(" ",args).strip();
        if(!enabled.contains(kind)){tell(p,"This community feed is disabled.");return true;}
        if(!FeedProtocol.safe(value,chat?240:400)||!chat&&value.length()<5){tell(p,chat?"Use /dchat <message> (up to 240 characters).":"Use /bug <description> (5–400 characters). Do not include secrets.");return true;}
        if(chat&&!canChat(p)){tell(p,"Network chat requires a whitelisted, permitted, unmuted online SMP account.");return true;}
        if(!chat&&!p.hasPermission("eloadoabridge.bug")){tell(p,"Bug reports are not available for this account.");return true;}
        if(!rate(kind+":"+p.getUniqueId(),chat?8000:120000)){tell(p,"Please wait before sending another "+(chat?"message.":"report."));return true;}
        UUID id=p.getUniqueId();
        boolean queued=submit(kind,p.getName(),value,result->{
            Player current=Bukkit.getPlayer(id);
            if(current!=p||!p.isOnline())return;
            if(result.equals("{\"kind\":\"ok\"}")){
                if(chat){if(canChat(p))broadcast(p,value,false);else tell(p,"Discord accepted the message, but in-game delivery is no longer permitted.");}
                else tell(p,"Bug report sent to private Discord staff. Thank you.");
            }else tell(p,"Delivery not confirmed. Contact staff or try again later.");
        });
        if(!queued)tell(p,"Feed busy or unavailable; nothing queued.");
        return true;
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void death(PlayerDeathEvent e){
        Player p=e.getEntity();if(!inWorld(p)||e.deathMessage()==null||!enabled.contains("death")||!rate("death:"+p.getUniqueId(),1000))return;
        // Only a public death event summary; never send coords, inventory, or private chat.
        var damage=p.getLastDamageCause();
        String cause=damage==null?"unknown cause":damage.getCause().name().toLowerCase(Locale.ROOT).replace('_',' ');
        submit("death",p.getName(),p.getName()+" died ("+cause+").",null);
    }
    @EventHandler(priority=EventPriority.MONITOR)
    public void achievement(PlayerAdvancementDoneEvent e){
        Player p=e.getPlayer();var a=e.getAdvancement();
        if(!inWorld(p)||!enabled.contains("achievement")||e.message()==null||!a.getKey().getNamespace().equals("minecraft")||a.getKey().getKey().startsWith("recipes/")||a.getDisplay()==null||!a.getDisplay().doesAnnounceToChat())return;
        if(!rate("achievement:"+p.getUniqueId(),1500))return;
        String key=a.getKey().getKey();String label=key.substring(key.lastIndexOf('/')+1).replace('_',' ');
        submit("achievement",p.getName(),"Completed: "+label,null);
    }
    @EventHandler(priority=EventPriority.MONITOR)
    public void loaded(ServerLoadEvent event){
        if(event.getType()==ServerLoadEvent.LoadType.STARTUP)submit("lifecycle","Server","Eloadoa SMP finished loading.",null);
    }
    void diagnostic(String key){
        if(!active||!enabled.contains("lifecycle"))return;
        String summary=switch(key){
            case "network" -> "Snapshot delivery unavailable; check the private bridge connection.";
            case "snapshot" -> "Snapshot rejected by the Discord bridge.";
            case "foreman" -> "Foreman data unavailable.";
            case "guilds" -> "Guild data unavailable.";
            case "maintenance" -> "Maintenance status unavailable.";
            case "wait" -> "Whitelist waiting snapshot unavailable.";
            default -> null;
        };
        if(summary==null)return;
        try{Bukkit.getScheduler().runTask(plugin,()->{
            if(active&&rate("diagnostic:"+key,60000))submit("lifecycle","Server",summary,null);
        });}catch(RuntimeException ignored){}
    }
    private void poll(){
        if(!active||!polling.compareAndSet(false,true))return;
        try{pollWorker.execute(()->{
            try{
                List<FeedProtocol.Chat> chats=FeedProtocol.decodeBatch(request.send("/bridge/v1/chat-poll","{\"schema\":3}"));
                if(chats.isEmpty()||!active)return;
                // Determine which players need offline permission resolution on the server thread.
                // Online accounts are checked by Bukkit at actual delivery; avoid needless LuckPerms storage reads.
                Future<Set<UUID>> classification=Bukkit.getScheduler().callSyncMethod(plugin,()->{
                    Set<UUID> offline=new HashSet<>();
                    for(var chat:chats)if(Bukkit.getPlayer(chat.player())==null)offline.add(chat.player());
                    return offline;
                });
                Set<UUID> offline;
                try{offline=classification.get(2,TimeUnit.SECONDS);}
                finally{if(!classification.isDone())classification.cancel(false);}
                if(!active)return;
                Map<UUID,CompletableFuture<Boolean>> checks=new HashMap<>();
                for(UUID id:offline)checks.put(id,offlinePermission.allowed(id));
                // Start all distinct offline queries together; a timeout cannot accumulate per message.
                CompletableFuture.allOf(checks.values().toArray(CompletableFuture[]::new)).get(4,TimeUnit.SECONDS);
                Set<UUID> allowed=new HashSet<>();
                checks.forEach((id,result)->{if(Boolean.TRUE.equals(result.getNow(false)))allowed.add(id);});
                if(active)Bukkit.getScheduler().runTask(plugin,()->{
                    // A disconnect between classification and delivery without a completed offline check fails closed.
                    for(var chat:chats)deliverDiscord(chat,allowed.contains(chat.player()));
                });
            }catch(InterruptedException e){Thread.currentThread().interrupt();}
            catch(Exception ignored){}
            finally{polling.set(false);}
        });}catch(RejectedExecutionException e){polling.set(false);}
    }
    @Override public void close(){active=false;if(pollTask!=null)pollTask.cancel();worker.shutdownNow();pollWorker.shutdownNow();cooldowns.clear();}
}
