package dev.eloadoa.bridge;

import org.bukkit.Bukkit;
import org.bukkit.plugin.Plugin;
import java.util.UUID;
import java.util.concurrent.*;

/** LuckPerms offline permission lookup. No disk/storage wait on the game thread. */
final class OfflineChatPermission {
    private final ClassLoader loader;
    private final Object api;
    private static final String ROOT="net.luckperms.api.";
    OfflineChatPermission(){
        ClassLoader l=null;Object a=null;
        try{
            Plugin lp=Bukkit.getPluginManager().getPlugin("LuckPerms");
            if(lp!=null&&lp.isEnabled()){
                l=lp.getClass().getClassLoader();
                a=Class.forName(ROOT+"LuckPermsProvider",true,l).getMethod("get").invoke(null);
            }
        }catch(ReflectiveOperationException|RuntimeException|LinkageError ignored){}
        loader=l;api=a;
    }
    private Class<?> type(String name)throws ClassNotFoundException{return Class.forName(ROOT+name,true,loader);}
    CompletableFuture<Boolean> allowed(UUID uuid){
        if(api==null)return CompletableFuture.completedFuture(false);
        try{
            Object manager=type("LuckPerms").getMethod("getUserManager").invoke(api);
            Object pending=type("model.user.UserManager").getMethod("loadUser",UUID.class).invoke(manager,uuid);
            return ((CompletableFuture<?>)pending).thenApply(this::hasPermission)
                .orTimeout(3,TimeUnit.SECONDS).exceptionally(error->false);
        }catch(ReflectiveOperationException|RuntimeException|LinkageError ignored){return CompletableFuture.completedFuture(false);}
    }
    private boolean hasPermission(Object user){
        if(user==null)return false;
        try{
            Object context=type("LuckPerms").getMethod("getContextManager").invoke(api);
            Object options=type("context.ContextManager").getMethod("getStaticQueryOptions").invoke(context);
            Object cached=type("model.user.User").getMethod("getCachedData").invoke(user);
            Object permissions=type("cacheddata.CachedDataManager").getMethod("getPermissionData",type("query.QueryOptions")).invoke(cached,options);
            Object result=type("cacheddata.CachedPermissionData").getMethod("checkPermission",String.class).invoke(permissions,"eloadoabridge.chat");
            // The registered Bukkit permission defaults to true, so undefined is not an explicit denial.
            return result instanceof Enum<?> value&&(value.name().equals("TRUE")||value.name().equals("UNDEFINED"));
        }catch(ReflectiveOperationException|RuntimeException|LinkageError ignored){return false;}
    }
}
