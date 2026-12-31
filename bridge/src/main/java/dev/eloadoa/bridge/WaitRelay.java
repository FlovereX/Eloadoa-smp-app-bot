package dev.eloadoa.bridge;

import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.*;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.plugin.messaging.PluginMessageListener;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Function;

/** Only checks the UUID of the real connected player. No arbitrary UUID input or admission mutation. */
final class WaitRelay implements PluginMessageListener,Listener {
    private final JavaPlugin plugin;
    private final Executor worker;
    private final Function<UUID,Byte> lookup;
    private final Map<UUID,Player> pending=new HashMap<>();
    private final Map<UUID,Long> cooldown=new HashMap<>();
    private volatile boolean active=true;
    WaitRelay(JavaPlugin plugin,Executor worker,Function<UUID,Byte> lookup){
        this.plugin=plugin;this.worker=worker;this.lookup=lookup;
        Bukkit.getMessenger().registerIncomingPluginChannel(plugin,WaitWire.CHANNEL,this);
        Bukkit.getMessenger().registerOutgoingPluginChannel(plugin,WaitWire.CHANNEL);
        Bukkit.getPluginManager().registerEvents(this,plugin);
    }
    private void reply(Player player,UUID nonce,byte result){
        if(active&&player.isOnline())player.sendPluginMessage(plugin,WaitWire.CHANNEL,WaitWire.encode(result,nonce));
    }
    @Override public void onPluginMessageReceived(String channel,Player player,byte[] bytes){
        if(!active||!WaitWire.CHANNEL.equals(channel)||!player.isOnline()||bytes==null||bytes.length!=18)return;
        if(!Bukkit.isPrimaryThread()){
            byte[] copy=bytes.clone();
            try{Bukkit.getScheduler().runTask(plugin,()->onPluginMessageReceived(channel,player,copy));}catch(RuntimeException ignored){}
            return;
        }
        WaitWire.Packet packet;
        try{packet=WaitWire.decode(bytes);}catch(IllegalArgumentException e){return;}
        if(packet.kind()!=WaitWire.REQUEST)return;
        UUID id=player.getUniqueId();long now=System.nanoTime()/1_000_000L;
        if(pending.containsKey(id)||now<cooldown.getOrDefault(id,Long.MIN_VALUE)||pending.size()>=32){reply(player,packet.nonce(),WaitWire.UNKNOWN);return;}
        cooldown.put(id,now+3000);pending.put(id,player);
        try{worker.execute(()->{
            byte kind;
            try{kind=lookup.apply(id);if(kind<WaitWire.ELIGIBLE||kind>WaitWire.UNKNOWN)kind=WaitWire.UNKNOWN;}
            catch(RuntimeException e){kind=WaitWire.UNKNOWN;}
            byte result=kind;
            if(active)try{Bukkit.getScheduler().runTask(plugin,()->{
                if(pending.get(id)!=player)return;
                pending.remove(id);
                if(Bukkit.getPlayer(id)==player)reply(player,packet.nonce(),result);
            });}catch(RuntimeException ignored){}
        });}catch(RejectedExecutionException e){pending.remove(id);reply(player,packet.nonce(),WaitWire.UNKNOWN);}
    }
    @EventHandler public void quit(PlayerQuitEvent event){UUID id=event.getPlayer().getUniqueId();pending.remove(id);cooldown.remove(id);}
    void close(){
        active=false;pending.clear();cooldown.clear();
        Bukkit.getMessenger().unregisterIncomingPluginChannel(plugin,WaitWire.CHANNEL);
        Bukkit.getMessenger().unregisterOutgoingPluginChannel(plugin,WaitWire.CHANNEL);
    }
}
