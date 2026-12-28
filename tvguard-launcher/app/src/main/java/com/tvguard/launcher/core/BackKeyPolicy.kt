package com.tvguard.launcher.core

enum class BackAction {
    CLOSE_MODAL,
    FOCUS_TV_BANNER,
    ALLOW_EXIT
}

object BackKeyPolicy {

    fun decide(hasOpenModal: Boolean, isDefaultHomeLauncher: Boolean): BackAction {
        if (hasOpenModal) return BackAction.CLOSE_MODAL
        return if (isDefaultHomeLauncher) BackAction.FOCUS_TV_BANNER else BackAction.ALLOW_EXIT
    }
}
