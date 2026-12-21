package com.starscout.app;

import android.app.Application;

/**
 * 进程级单例：持有离线翻译服务。
 *
 * 模型不再打包，所以启动时只做两件事：把 1.4MB 的分词词表从 assets 释放到私有目录，
 * 以及——如果模型此前已下载过——后台预热 ONNX session（让第一次点「译为中文」不用等加载）。
 */
public class StarScoutApp extends Application {

    private TranslationService translation;

    @Override
    public void onCreate() {
        super.onCreate();
        translation = new TranslationService(this);
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            new Thread(() -> {
                try {
                    translation.prepare();
                    if (translation.state() == TranslationService.State.INSTALLED) {
                        translation.ensureLoadedIfPossible();
                    }
                } catch (Throwable ignored) {
                }
            }, "starscout-mt-prepare").start();
        }, 600);
    }

    TranslationService translation() {
        return translation;
    }
}
