package com.paksap.app;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.concurrent.TimeUnit;
import okhttp3.*;

/** Opt-in encrypted text receiver. No WebView, account credential or private
 * key is required. The receive capability lives only in this process. */
public final class MessageReceiverService extends Service {
    private static final String CHANNEL="paksap_background";
    private static final int ONGOING=193;
    private static final OkHttpClient HTTP=new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).pingInterval(30,TimeUnit.SECONDS).build();
    private final Handler main=new Handler(Looper.getMainLooper());
    static volatile String status="stopped";
    private volatile WebSocket socket;
    private String ticket,owner;
    private int attempt;
    private PendingIntent open;
    @Override public IBinder onBind(Intent intent){return null;}

    private static SQLiteDatabase openDb(Context context){
        SQLiteDatabase db=context.openOrCreateDatabase("paksap-receiver.db",MODE_PRIVATE,null);
        db.execSQL("CREATE TABLE IF NOT EXISTS inbox(owner TEXT,k TEXT PRIMARY KEY,expiry INTEGER,body TEXT)");
        db.delete("inbox","expiry<=?",new String[]{Long.toString(System.currentTimeMillis())});
        return db;
    }
    static synchronized void clear(Context context){
        try(SQLiteDatabase db=openDb(context)){db.delete("inbox",null,null);}catch(Exception ignored){}
    }
    static synchronized String read(Context context,String owner){
        JSONArray rows=new JSONArray();
        try(SQLiteDatabase db=openDb(context);Cursor c=db.rawQuery("SELECT body FROM inbox WHERE owner=? ORDER BY rowid LIMIT 256",new String[]{owner})){
            while(c.moveToNext())rows.put(new JSONObject(c.getString(0)));
        }catch(Exception ignored){}
        return rows.toString();
    }
    static synchronized void forget(Context context,String owner,String key){
        try(SQLiteDatabase db=openDb(context)){db.delete("inbox","owner=? AND k=?",new String[]{owner,key});}catch(Exception ignored){}
    }
    private static synchronized boolean store(Context context,String owner,JSONObject payload) throws Exception {
        JSONObject envelope=payload.getJSONObject("envelope");
        if(!"text".equals(envelope.getString("msgType"))||!owner.equals(envelope.getString("recipientUid")))return false;
        String key=owner+":"+envelope.getString("senderUid")+":"+envelope.getString("id");
        payload.put("key",key);
        try(SQLiteDatabase db=openDb(context);Cursor c=db.rawQuery("SELECT COUNT(*) FROM inbox",null)){
            if(!c.moveToFirst()||c.getInt(0)>=256)return false;
            android.content.ContentValues row=new android.content.ContentValues();
            row.put("owner",owner);row.put("k",key);row.put("expiry",payload.getLong("expiresAt"));row.put("body",payload.toString());
            return db.insertWithOnConflict("inbox",null,row,SQLiteDatabase.CONFLICT_IGNORE)!=-1;
        }
    }
    private Notification ongoing(String text){
        return new Notification.Builder(this,CHANNEL).setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle("Paksap").setContentText(text).setContentIntent(open).setOngoing(true)
            .setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PRIVATE).build();
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null){stopSelf();return START_NOT_STICKY;}
        owner=intent.getStringExtra("owner");ticket=intent.getStringExtra("ticket");
        try{
            NotificationManager manager=getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,"Background messaging",NotificationManager.IMPORTANCE_LOW));
            open=PendingIntent.getActivity(this,193,new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP),PendingIntent.FLAG_IMMUTABLE);
            Notification notice=ongoing("Connecting for encrypted texts…");
            if(Build.VERSION.SDK_INT>=34)startForeground(ONGOING,notice,ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
            else startForeground(ONGOING,notice);
            disconnect();
            attempt=0;
            connect();
        }catch(Exception error){stopSelf();}
        return START_NOT_STICKY;
    }
    private void connect(){
        status="connecting";
        final String identity=owner,capability=ticket;
        socket=HTTP.newWebSocket(new Request.Builder().url("wss://paksap.com/ws").build(),new WebSocketListener(){
            @Override public void onOpen(WebSocket ws,Response response){
                ws.send("{\"type\":\"push:listen\",\"ticket\":\""+capability+"\"}");
            }
            @Override public void onMessage(WebSocket ws,String text){
                if(socket!=ws||text.length()>90000)return;
                try{
                    JSONObject data=new JSONObject(text);
                    NotificationManager manager=getSystemService(NotificationManager.class);
                    if("push:listening".equals(data.optString("type"))){
                        main.post(()->{
                            if(socket!=ws)return;
                            status="connected";attempt=0;
                            manager.notify(ONGOING,ongoing("Receiving encrypted texts · Pause in Settings"));
                        });
                        return;
                    }
                    String kind=data.optString("kind");
                    if(data.optLong("expiresAt")<=System.currentTimeMillis())return;
                    boolean call="paksap-call".equals(kind);
                    if("paksap-text".equals(kind)){
                        if(!store(MessageReceiverService.this,identity,data))return;
                    }else if(!call&&!"paksap-message".equals(kind)&&!"paksap-file".equals(kind))return;
                    if(socket!=ws||!manager.areNotificationsEnabled())return;
                    Notification.Builder b=new Notification.Builder(MessageReceiverService.this,call?"paksap_calls":"paksap_messages")
                        .setSmallIcon(android.R.drawable.stat_notify_chat).setContentTitle("Paksap")
                        .setContentText(call?"Incoming call":"paksap-file".equals(kind)?"File waiting":"New encrypted message")
                        .setContentIntent(open).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE);
                    if(call)b.setTimeoutAfter(30000);
                    manager.notify(call?2:1,b.build());
                }catch(Exception ignored){/* Sender retains unacknowledged items. */}
            }
            @Override public void onClosing(WebSocket ws,int code,String reason){ws.close(1000,null);retry(ws,code);}
            @Override public void onFailure(WebSocket ws,Throwable error,Response response){retry(ws,0);}
        });
    }
    private void retry(WebSocket ws,int code){
        main.post(()->{
            if(socket!=ws)return;
            socket=null;
            if(code==4003||code==1008){stopSelf();return;}
            status="reconnecting";
            getSystemService(NotificationManager.class).notify(ONGOING,ongoing("Reconnecting for encrypted texts…"));
            main.postDelayed(this::connect,Math.min(60000,1000L<<Math.min(6,attempt++)));
        });
    }
    private void disconnect(){
        main.removeCallbacksAndMessages(null);
        WebSocket old=socket;socket=null;
        if(old!=null)old.cancel();
    }
    @Override public void onDestroy(){
        disconnect();ticket=null;owner=null;status="stopped";
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
