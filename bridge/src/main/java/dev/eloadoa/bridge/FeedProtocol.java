package dev.eloadoa.bridge;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;

final class FeedProtocol {
    static final Set<String> KINDS=Set.of("chat","death","achievement","bug","auction","alert","lifecycle");
    private static final Pattern RESPONSE=Pattern.compile("\\{\"kind\":\"message\",\"uuid\":\"([0-9a-f-]{36})\",\"text\":\"([A-Za-z0-9+/=]{1,1600})\"(?:,\"display\":\"([A-Za-z0-9+/=]{1,400})\")?}");
    record Chat(UUID player,String text,String display){}
    private FeedProtocol(){}
    static boolean safe(String value,int max){
        if(value==null||value.isBlank()||!value.equals(value.strip())||value.length()>max)return false;
        for(int i=0;i<value.length();){
            int cp=value.codePointAt(i),type=Character.getType(cp);
            if(type==Character.CONTROL||type==Character.FORMAT||type==Character.SURROGATE||cp=='§'||cp==0x2028||cp==0x2029)return false;
            i+=Character.charCount(cp);
        }
        return true;
    }
    /** Emoji such as families are several emoji held together by an invisible character that the feed refuses. */
    static String unjoined(String value){return value.replace("\u200d","");}
    static String event(String kind,String player,String value){
        if(!KINDS.contains(kind)||!safe(player,33)||!safe(value,kind.equals("chat")?240:400))throw new IllegalArgumentException("Invalid feed event");
        return "{\"id\":\""+UUID.randomUUID().toString().replace("-","")+"\",\"kind\":"+BridgeProtocol.json(kind)+",\"player\":"+BridgeProtocol.json(player)+",\"text\":"+BridgeProtocol.json(value)+"}";
    }
    static final int CHAT_BATCH_LIMIT=4, CHAT_REPLY_LIMIT=8192;
    static List<Chat> decodeBatch(String response){
        if("{\"kind\":\"none\"}".equals(response))return List.of();
        String prefix="{\"kind\":\"batch\",\"messages\":[";
        if(response==null||response.length()>CHAT_REPLY_LIMIT||!response.startsWith(prefix)||!response.endsWith("]}"))
            throw new IllegalArgumentException("Invalid chat batch");
        String body=response.substring(prefix.length(),response.length()-2);
        if(body.isEmpty())throw new IllegalArgumentException("Empty chat batch");
        // Each element consists solely of fixed JSON fields, UUID and Base64; no nested data or escaping.
        String[] entries=body.split("(?<=\\}),(?=\\{)",-1);
        if(entries.length>CHAT_BATCH_LIMIT)throw new IllegalArgumentException("Too many chat messages");
        List<Chat> chats=new ArrayList<>(entries.length);
        for(String entry:entries){
            Chat chat=decode(entry);
            if(chat==null||chat.display()==null)throw new IllegalArgumentException("Missing chat member identity");
            chats.add(chat);
        }
        return List.copyOf(chats);
    }
    static Chat decode(String response){
        if("{\"kind\":\"none\"}".equals(response))return null;
        Matcher m=RESPONSE.matcher(response);
        if(!m.matches())throw new IllegalArgumentException("Invalid chat response");
        UUID id=UUID.fromString(m.group(1));
        if(!id.toString().equals(m.group(1)))throw new IllegalArgumentException("Invalid UUID");
        byte[] raw=Base64.getDecoder().decode(m.group(2));
        String text=new String(raw,StandardCharsets.UTF_8);
        if(!Arrays.equals(raw,text.getBytes(StandardCharsets.UTF_8))||!safe(text,240))throw new IllegalArgumentException("Invalid chat text");
        String display=null;
        if(m.group(3)!=null){
            byte[] name=Base64.getDecoder().decode(m.group(3));
            display=new String(name,StandardCharsets.UTF_8);
            if(!Arrays.equals(name,display.getBytes(StandardCharsets.UTF_8))||!safe(display,48))throw new IllegalArgumentException("Invalid Discord display");
        }
        return new Chat(id,text,display);
    }
}
