package dev.eloadoa.bridge;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.TextComponent;
import java.util.Set;
import java.util.UUID;

/** Positive public audience test; restricted or unfamiliar component types fail closed. */
final class PublicChatPolicy {
    private PublicChatPolicy(){}
    static boolean publicAudience(Set<UUID> online,Set<UUID> viewers,boolean console,boolean knownAudience,boolean visible){
        return console&&knownAudience&&visible&&!online.isEmpty()&&online.equals(viewers);
    }
    static String plain(Component component){
        StringBuilder out=new StringBuilder();
        if(!append(component,out,0,new int[]{0}))return null;
        String text=FeedProtocol.unjoined(out.toString());
        return FeedProtocol.safe(text,240)&&!text.startsWith("/")?text:null;
    }
    private static boolean append(Component component,StringBuilder out,int depth,int[] nodes){
        if(depth>16||++nodes[0]>128||!(component instanceof TextComponent text))return false;
        out.append(text.content());
        if(out.length()>240)return false;
        for(Component child:text.children())if(!append(child,out,depth+1,nodes))return false;
        return true;
    }
}
