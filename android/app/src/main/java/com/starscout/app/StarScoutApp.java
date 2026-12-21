package com.starscout.app;

import android.app.Application;

/** 进程级单例：持有离线翻译服务，并在首次启动后台释放内置模型。 */
public class StarScoutApp extends Application {

    private TranslationService translation;

    @Override
    public void onCreate() {
        super.onCreate();
        translation = new TranslationService(this);
        if (translation.state() != TranslationService.State.INSTALLED) {
            // 首次启动尽快释放内置模型（163MB），让首次点开翻译时已就绪
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                new Thread(() -> {
                    try {
                        if (translation.prepare()) translation.ensureLoadedIfPossible();
                    } catch (Throwable ignored) {
                    }
                }, "starscout-mt-prepare").start();
            }, 1200);
        }
    }

    TranslationService translation() {
        return translation;
    }
}
