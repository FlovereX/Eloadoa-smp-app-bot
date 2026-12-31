package dev.eloadoa.bridge;

import java.util.*;

/** Per-player waits and per-minute totals. Chat is counted apart, so it can never use up room for bug reports and alerts. */
final class FeedRate {
    static final int CHAT_PER_MINUTE=240, EVENTS_PER_MINUTE=100;
    private final Map<String,Long> cooldowns=new HashMap<>();
    private long window;private int chat,events;
    FeedRate(long now){window=now;}
    boolean allow(String key,long delay,long now){
        cooldowns.entrySet().removeIf(e->e.getValue()<=now);
        if(cooldowns.size()>=1000||cooldowns.containsKey(key))return false;
        if(now-window>=60000){window=now;chat=0;events=0;}
        if(key.startsWith("chat:")){if(chat>=CHAT_PER_MINUTE)return false;chat++;}
        else{if(events>=EVENTS_PER_MINUTE)return false;events++;}
        cooldowns.put(key,now+delay);return true;
    }
    void clear(){cooldowns.clear();}
}
