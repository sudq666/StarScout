package com.starscout.app;

import android.app.Application;

/**
 * 进程级单例：持有离线翻译服务 + 崩溃日志。
 *
 * 1.1.0 起这里不再自动加载 ONNX：模型 3 个会话加起来 200MB+，盒子内存一紧，
 * 启动时加载就是「打开应用/下完离线包就闪退」。现在只在后台释放 1.4MB 词表，
 * 真正的模型加载推迟到用户第一次点「译为中文」，且整段在 try/catch 里，失败只报错不崩。
 */
public class StarScoutApp extends Application {

    private TranslationService translation;

    @Override
    public void onCreate() {
        super.onCreate();
        CrashLog.install(this);
        translation = new TranslationService(this);
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            new Thread(() -> {
                try {
                    translation.prepare();
                    CrashLog.note(this, "mt state=" + translation.state()
                            + " installed=" + translation.models().installedBytes());
                } catch (Throwable t) {
                    CrashLog.note(this, "mt prepare failed: " + t);
                }
            }, "starscout-mt-prepare").start();
        }, 600);
    }

    TranslationService translation() {
        return translation;
    }
}
