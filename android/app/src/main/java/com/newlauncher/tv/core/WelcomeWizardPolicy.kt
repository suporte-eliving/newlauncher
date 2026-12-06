package com.newlauncher.tv.core

/**
 * Etapas do Assistente de Boas-Vindas em 3 passos (NewLauncher v5.1.0).
 */
enum class WelcomeWizardStep {
    STEP_1_SHIELD,
    STEP_2_CLEAN,
    STEP_3_READY
}

/**
 * Política pura (100% JVM) que governa a exibição única do Assistente de Boas-Vindas pós-ativação
 * e a transição automática de passos ao retornar das Configurações de Acessibilidade.
 */
object WelcomeWizardPolicy {

    /**
     * Exibe o Assistente 1 única vez após ativação SOMENTE quando:
     * - TV já está vinculada (`isEnrolled == true`);
     * - Launcher não está bloqueado (`!isLauncherLocked`);
     * - Assistente ainda não foi concluído nem pulado (`!isWelcomeWizardCompleted`);
     * - Não é Device Owner (`!isDeviceOwner`, pois Device Owner já tem proteção automática completa);
     * - Acessibilidade ainda não está ativa (`!isAccessibilityEnabled`);
     * - Não há outro modal ativo nem fluxo expresso de download em andamento.
     */
    fun shouldShowOnFirstActivation(
        isEnrolled: Boolean,
        isLauncherLocked: Boolean,
        isWelcomeWizardCompleted: Boolean,
        isDeviceOwner: Boolean,
        isAccessibilityEnabled: Boolean,
        hasActiveDialog: Boolean,
        hasPendingDownloadFlow: Boolean = false
    ): Boolean {
        return isEnrolled &&
            !isLauncherLocked &&
            !isWelcomeWizardCompleted &&
            !isDeviceOwner &&
            !isAccessibilityEnabled &&
            !hasActiveDialog &&
            !hasPendingDownloadFlow
    }

    /**
     * Avança automaticamente do Passo 1 para o Passo 2 quando o cliente retorna
     * com a Acessibilidade recém-ativada.
     */
    fun nextStepAfterAccessibilityReturn(
        currentStep: WelcomeWizardStep,
        isAccessibilityNowEnabled: Boolean
    ): WelcomeWizardStep {
        return if (currentStep == WelcomeWizardStep.STEP_1_SHIELD && isAccessibilityNowEnabled) {
            WelcomeWizardStep.STEP_2_CLEAN
        } else {
            currentStep
        }
    }
}
