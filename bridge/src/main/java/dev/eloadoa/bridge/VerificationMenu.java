package dev.eloadoa.bridge;

import java.util.*;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.Function;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.event.ClickEvent;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.InventoryHolder;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.inventory.meta.SkullMeta;
import org.bukkit.plugin.java.JavaPlugin;

import static dev.eloadoa.bridge.VerificationProtocol.Status;

/** Main-thread-only menu state. Network IO runs in the bridge's bounded worker pool. */
final class VerificationMenu implements Listener {
    private static final String APPLICATION = "https://floverex.dev/eloadoa-smp";
    private static final String RULES = APPLICATION + "/rules";
    private static final String CHANNEL = "BungeeCord";
    private static final int LINK=20, APPLY=22, REVIEW=24, RULEBOOK=30, REFRESH=32, ENTER=40, CLOSE=44;
    private final JavaPlugin plugin;
    private final Executor workers;
    private final Function<UUID, Status> lookup;
    private final Map<UUID, Result> results = new HashMap<>();
    private final Map<UUID, Player> pending = new HashMap<>();
    private final Map<UUID, Long> nextRefresh = new HashMap<>(), nextTransfer = new HashMap<>();
    private volatile boolean active = true;
    private record Result(Status status, long checkedAt) {}
    private static final class Menu implements InventoryHolder {
        private final UUID owner;
        private final Inventory inventory;
        Menu(UUID owner) {
            this.owner=owner;
            inventory=Bukkit.createInventory(this,45,Component.text("Eloadoa | Verification",NamedTextColor.GOLD));
        }
        @Override public Inventory getInventory(){return inventory;}
    }
    VerificationMenu(JavaPlugin plugin, Executor workers, Function<UUID, Status> lookup) {
        this.plugin=plugin; this.workers=workers; this.lookup=lookup;
        Bukkit.getPluginManager().registerEvents(this,plugin);
        Bukkit.getMessenger().registerOutgoingPluginChannel(plugin,CHANNEL);
    }
    private static long now(){return System.nanoTime()/1_000_000;}
    private static Component text(String s, NamedTextColor color) {
        return Component.text(s,color).decoration(TextDecoration.ITALIC,false);
    }
    private static Component strong(String s, NamedTextColor color) {
        return text(s,color).decorate(TextDecoration.BOLD);
    }
    private static ItemStack item(Material material, String label, NamedTextColor color, Component... lore) {
        ItemStack item = new ItemStack(material);
        ItemMeta meta = item.getItemMeta();
        meta.displayName(strong(label,color));
        meta.lore(List.of(lore));
        item.setItemMeta(meta);
        return item;
    }
    private Menu current(Player player) {
        Inventory inventory=player.getOpenInventory().getTopInventory();
        return inventory.getHolder() instanceof Menu m && m.owner.equals(player.getUniqueId()) ? m : null;
    }
    private void render(Player player,Menu menu) {
        Inventory inv=menu.inventory;
        UUID id=player.getUniqueId();
        Result result=results.get(id);
        Status status=pending.containsKey(id)?Status.CHECKING:result==null?Status.UNAVAILABLE:result.status();
        if(status==Status.LINKED && !VerificationProtocol.mayTryTransfer(status,now()-result.checkedAt())) status=Status.UNAVAILABLE;
        ItemStack neutral=item(Material.GRAY_STAINED_GLASS_PANE," ",NamedTextColor.GRAY);
        ItemStack accent=item(Material.ORANGE_STAINED_GLASS_PANE," ",NamedTextColor.GOLD);
        for(int slot=0;slot<45;slot++){
            int col=slot%9,row=slot/9;
            inv.setItem(slot,row==0||row==4||col==0||col==8?accent:neutral);
        }
        ItemStack profile=item(Material.PLAYER_HEAD,player.getName(),NamedTextColor.GOLD,
            text("Confirmed onboarding steps: "+VerificationProtocol.confirmedSteps(status)+"/3",NamedTextColor.WHITE),
            text(status==Status.LINKED?"■ □ □":"□ □ □",status==Status.LINKED?NamedTextColor.GREEN:NamedTextColor.GRAY),
            text("Account link • Application • Staff review",NamedTextColor.GRAY),
            text("Website review status is not synchronized.",NamedTextColor.DARK_GRAY));
        if(profile.getItemMeta() instanceof SkullMeta meta){meta.setOwningPlayer(player);profile.setItemMeta(meta);}
        inv.setItem(4,profile);
        inv.setItem(LINK,switch(status){
            case LINKED -> item(Material.LIME_DYE,"1. Account linked",NamedTextColor.GREEN,text("Your Minecraft identity is linked.",NamedTextColor.GRAY),text("Click for linking instructions.",NamedTextColor.YELLOW));
            case UNLINKED -> item(Material.RED_DYE,"1. Link your account",NamedTextColor.RED,text("Use /link in Discord.",NamedTextColor.GRAY),text("Then /discordlink <code> here.",NamedTextColor.GRAY),text("Click for instructions.",NamedTextColor.YELLOW));
            case CHECKING -> item(Material.YELLOW_DYE,"1. Checking account",NamedTextColor.YELLOW,text("Contacting the Discord bot...",NamedTextColor.GRAY));
            case UNAVAILABLE -> item(Material.GRAY_DYE,"1. Link status unavailable",NamedTextColor.GRAY,text("Refresh to try again.",NamedTextColor.GRAY),text("Click for linking instructions.",NamedTextColor.YELLOW));
        });
        inv.setItem(APPLY,item(Material.WRITABLE_BOOK,"2. Apply to Eloadoa",NamedTextColor.GOLD,
            text("Submit your application on the website.",NamedTextColor.GRAY),text("Submission status: not synchronized",NamedTextColor.GRAY),text("Click to get the application link.",NamedTextColor.YELLOW)));
        inv.setItem(REVIEW,item(Material.PAPER,"3. Staff review",NamedTextColor.GOLD,
            text("Staff must verify and approve your application.",NamedTextColor.GRAY),text("Review status: not synchronized",NamedTextColor.GRAY),text("Linking alone does not grant access.",NamedTextColor.DARK_GRAY)));
        inv.setItem(RULEBOOK,item(Material.BOOK,"Server rules",NamedTextColor.WHITE,text("Click to get the rules link.",NamedTextColor.YELLOW)));
        inv.setItem(REFRESH,item(Material.CLOCK,"Refresh verification",NamedTextColor.AQUA,text("Check live account-link status.",NamedTextColor.GRAY),text("Click to refresh.",NamedTextColor.YELLOW)));
        boolean linked=status==Status.LINKED;
        inv.setItem(ENTER,item(linked?Material.ENDER_PEARL:Material.IRON_DOOR,linked?"Try entering Eloadoa SMP":"SMP access",linked?NamedTextColor.GREEN:NamedTextColor.GRAY,
            text(linked?"Only approved, whitelisted players can enter.":"Link your Minecraft account first.",NamedTextColor.GRAY),
            text(linked?"Click to request a normal server transfer.":"Already approved? Use /server eloadoa.",NamedTextColor.YELLOW)));
        inv.setItem(CLOSE,item(Material.BARRIER,"Close",NamedTextColor.RED));
    }
    void open(Player player) {
        if(!active||!player.isOnline())return;
        Menu menu=new Menu(player.getUniqueId());
        render(player,menu);player.openInventory(menu.inventory);
        refresh(player,false);
    }
    void linked(Player player) {
        // Drop any stale pre-link result; the bot is authoritative.
        results.remove(player.getUniqueId());
        nextRefresh.remove(player.getUniqueId());
        if(current(player)!=null)refresh(player,true);
    }
    private void refresh(Player player,boolean manual) {
        UUID id=player.getUniqueId();
        Menu menu=current(player);
        if(menu==null)return;
        if(pending.containsKey(id)||now()<nextRefresh.getOrDefault(id,Long.MIN_VALUE)){
            if(manual)player.sendMessage(text("Please wait briefly before refreshing.",NamedTextColor.GRAY));
            render(player,menu);return;
        }
        nextRefresh.put(id,now()+3000);
        pending.put(id,player);
        render(player,menu);
        try {
            workers.execute(()->{
                Status status;
                try{status=lookup.apply(id);}catch(RuntimeException error){status=Status.UNAVAILABLE;}
                Status value=status;
                if(active)try{Bukkit.getScheduler().runTask(plugin,()->{
                    if(pending.get(id)!=player)return;
                    pending.remove(id);
                    if(!active||!player.isOnline())return;
                    results.put(id,new Result(value,now()));
                    Menu present=current(player);
                    if(present!=null)render(player,present);
                });}catch(RuntimeException ignored){}
            });
        } catch(RejectedExecutionException error) {
            pending.remove(id);
            results.put(id,new Result(Status.UNAVAILABLE,now()));
            render(player,menu);
        }
    }
    private void sayLink(Player p,String title,String url) {
        p.closeInventory();
        p.sendMessage(strong(title,NamedTextColor.GOLD));
        p.sendMessage(text(url,NamedTextColor.AQUA).clickEvent(ClickEvent.openUrl(url)));
        p.sendMessage(text("Use /verify to reopen this menu.",NamedTextColor.GRAY));
    }
    private void explainLink(Player p) {
        p.closeInventory();
        p.sendMessage(strong("Account verification",NamedTextColor.GOLD));
        p.sendMessage(text("1. Use /link in the Eloadoa Discord server.",NamedTextColor.WHITE));
        p.sendMessage(text("2. Type /discordlink <code> here. Keep the code private.",NamedTextColor.WHITE));
        p.sendMessage(text("3. Use /verify to check your link status.",NamedTextColor.WHITE));
    }
    private void transfer(Player player) {
        UUID id=player.getUniqueId();
        Result result=results.get(id);
        if(result==null||pending.containsKey(id)||!VerificationProtocol.mayTryTransfer(result.status(),now()-result.checkedAt())){
            player.sendMessage(text("Link your account and refresh first. Already approved? Use /server eloadoa.",NamedTextColor.YELLOW));
            return;
        }
        if(now()<nextTransfer.getOrDefault(id,Long.MIN_VALUE))return;
        nextTransfer.put(id,now()+5000);
        player.closeInventory();
        player.sendMessage(text("Requesting SMP connection. Your whitelist access will be checked by the SMP.",NamedTextColor.GOLD));
        try{player.sendPluginMessage(plugin,CHANNEL,VerificationProtocol.connect());}
        catch(RuntimeException error){player.sendMessage(text("Use /server eloadoa to try again.",NamedTextColor.YELLOW));}
    }
    @EventHandler public void click(InventoryClickEvent event) {
        if(!(event.getView().getTopInventory().getHolder() instanceof Menu m))return;
        event.setCancelled(true);
        if(!(event.getWhoClicked() instanceof Player p)||!p.getUniqueId().equals(m.owner)||event.getRawSlot()<0||event.getRawSlot()>=45)return;
        if(!event.isLeftClick()&&!event.isRightClick()||event.isShiftClick())return;
        int slot=event.getRawSlot();
        // Close/open/transfer only outside the inventory event.
        Bukkit.getScheduler().runTask(plugin,()->{
            if(!active||!p.isOnline()||current(p)!=m)return;
            switch(slot) {
                case LINK -> explainLink(p);
                case APPLY -> sayLink(p,"Apply to Eloadoa SMP",APPLICATION);
                case REVIEW -> p.sendMessage(text("Application decisions are not synchronized yet. Ask staff in Discord to confirm your review.",NamedTextColor.YELLOW));
                case RULEBOOK -> sayLink(p,"Eloadoa rules",RULES);
                case REFRESH -> refresh(p,true);
                case ENTER -> transfer(p);
                case CLOSE -> p.closeInventory();
                default -> {}
            }
        });
    }
    @EventHandler public void drag(InventoryDragEvent event) {
        if(event.getView().getTopInventory().getHolder() instanceof Menu)event.setCancelled(true);
    }
    @EventHandler public void quit(PlayerQuitEvent event) {
        UUID id=event.getPlayer().getUniqueId();
        pending.remove(id);results.remove(id);nextRefresh.remove(id);nextTransfer.remove(id);
    }
    void close() {
        active=false;
        for(Player player:Bukkit.getOnlinePlayers())if(current(player)!=null)player.closeInventory();
        pending.clear();results.clear();nextRefresh.clear();nextTransfer.clear();
        Bukkit.getMessenger().unregisterOutgoingPluginChannel(plugin,CHANNEL);
    }
}
