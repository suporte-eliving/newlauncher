package com.newlauncher.tv.ui

import android.app.Dialog
import android.content.Context
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import com.newlauncher.tv.R
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.DirectSupportMessage
import com.newlauncher.tv.core.PhoneAndQrHelper
import com.newlauncher.tv.core.PixPaymentConfig
import com.newlauncher.tv.core.WhiteLabelProfile
import com.newlauncher.tv.databinding.DialogDirectMessageBinding
import com.newlauncher.tv.system.QrBitmapRenderer

/**
 * Modal legível para idosos usado para:
 * 1. Mensagens diretas enviadas pelo revendedor (`SHOW_SUPPORT_MESSAGE` / `direct_message`);
 * 2. Visualização ampliada do QR Code PIX real ao clicar no slide PIX do carrossel lateral.
 */
class DirectMessageDialog(
    context: Context,
    badge: String,
    title: String,
    body: String,
    extraHighlight: String = "",
    qrPayload: String = "",
    qrCaption: String = "",
    isPixBadge: Boolean = false,
    primaryButtonText: String = context.getString(R.string.direct_message_ok),
    secondaryButtonText: String? = null,
    private val onSecondaryClick: (() -> Unit)? = null,
    private val onAcknowledged: (() -> Unit)? = null
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogDirectMessageBinding.inflate(LayoutInflater.from(context))

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.74f).toInt().coerceAtLeast(700)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        binding.tvDirectMsgBadge.text = badge
        if (isPixBadge) {
            binding.tvDirectMsgBadge.setBackgroundResource(R.drawable.bg_pix_tag_pill)
            binding.tvDirectMsgBadge.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
        }
        binding.tvDirectMsgTitle.text = title
        binding.tvDirectMsgBody.text = body

        if (extraHighlight.isNotBlank()) {
            binding.tvDirectMsgExtra.text = extraHighlight
            binding.tvDirectMsgExtra.visibility = View.VISIBLE
        }

        if (qrPayload.isNotBlank()) {
            binding.ivDirectMsgQr.setImageBitmap(QrBitmapRenderer.render(qrPayload, 360))
            binding.tvDirectMsgQrCaption.text = qrCaption
            binding.boxDirectMsgQr.visibility = View.VISIBLE
        }

        binding.btnDirectMsgPrimary.text = primaryButtonText
        FocusHelper.attachFocusScale(binding.btnDirectMsgPrimary, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachPressFeedback(binding.btnDirectMsgPrimary)
        binding.btnDirectMsgPrimary.setOnClickListener {
            dismiss()
        }

        if (!secondaryButtonText.isNullOrBlank() && onSecondaryClick != null) {
            binding.btnDirectMsgSecondary.text = secondaryButtonText
            binding.btnDirectMsgSecondary.visibility = View.VISIBLE
            FocusHelper.attachFocusScale(binding.btnDirectMsgSecondary, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
            FocusHelper.attachPressFeedback(binding.btnDirectMsgSecondary)
            binding.btnDirectMsgSecondary.setOnClickListener {
                dismiss()
                onSecondaryClick.invoke()
            }
        }

        setOnDismissListener { onAcknowledged?.invoke() }

        binding.root.post {
            FocusHelper.animateDialogEnter(binding.root)
            binding.btnDirectMsgPrimary.requestFocus()
        }
    }

    companion object {
        fun fromDirectMessage(
            context: Context,
            msg: DirectSupportMessage,
            profile: WhiteLabelProfile,
            pix: PixPaymentConfig,
            onAcknowledged: () -> Unit
        ): DirectMessageDialog {
            val isPix = msg.qrMode == "PIX"
            val qrPayload = if (msg.showQr) {
                when {
                    msg.qrContent.isNotBlank() -> msg.qrContent
                    isPix && pix.brcodePayload.isNotBlank() -> pix.brcodePayload
                    else -> CommercialV3Parser.sanitizeWhatsappQr("", profile.supportContact, profile.displayBrand)
                }
            } else {
                ""
            }
            val qrCaption = when {
                !msg.showQr || qrPayload.isBlank() -> ""
                isPix -> "Aponte a câmera do app do seu banco para pagar via PIX"
                else -> "Aponte a câmera para falar no WhatsApp"
            }
            val phone = PhoneAndQrHelper.formatBrazilianPhone(profile.supportContact)
            val extra = when {
                isPix && pix.pixKey.isNotBlank() -> {
                    val v = CommercialV3Parser.formatCurrencyBrl(pix.amountBrl)
                    if (v.isNotBlank()) "Chave PIX: ${pix.pixKey}  ·  $v" else "Chave PIX: ${pix.pixKey}"
                }
                phone.isNotBlank() -> "Atendimento: $phone"
                else -> ""
            }
            return DirectMessageDialog(
                context = context,
                badge = if (isPix) "AVISO · PIX" else "AVISO DO ATENDIMENTO",
                title = msg.title.ifBlank { "Aviso Importante" },
                body = msg.body,
                extraHighlight = extra,
                qrPayload = qrPayload,
                qrCaption = qrCaption,
                isPixBadge = isPix,
                primaryButtonText = context.getString(R.string.direct_message_ok),
                onAcknowledged = onAcknowledged
            )
        }

        fun forPixPayment(
            context: Context,
            pix: PixPaymentConfig,
            brcodeOverride: String,
            title: String,
            subtitle: String,
            supportContact: String,
            hasMultipleSlides: Boolean,
            onNextSlide: () -> Unit
        ): DirectMessageDialog {
            val brcode = brcodeOverride.ifBlank { pix.brcodePayload }
            val amountLabel = CommercialV3Parser.formatCurrencyBrl(pix.amountBrl)
            val body = buildString {
                if (subtitle.isNotBlank()) append(subtitle).append("\n\n")
                if (pix.merchantName.isNotBlank()) append("Favorecido: ").append(pix.merchantName).append("\n")
                if (amountLabel.isNotBlank()) append("Valor: ").append(amountLabel).append("\n")
                val phone = PhoneAndQrHelper.formatBrazilianPhone(supportContact)
                if (phone.isNotBlank()) append("Dúvidas pelo WhatsApp: ").append(phone)
            }.trim()

            return DirectMessageDialog(
                context = context,
                badge = "PAGAMENTO PIX",
                title = title.ifBlank { "Renove pelo PIX" },
                body = body.ifBlank { "Escaneie o QR Code ao lado com o aplicativo do seu banco." },
                extraHighlight = if (pix.pixKey.isNotBlank()) "Chave PIX: ${pix.pixKey}" else "",
                qrPayload = brcode,
                qrCaption = "Escaneie com o app do seu banco (BR Code oficial)",
                isPixBadge = true,
                primaryButtonText = context.getString(R.string.close),
                secondaryButtonText = if (hasMultipleSlides) "Próximo aviso" else null,
                onSecondaryClick = if (hasMultipleSlides) onNextSlide else null
            )
        }
    }
}
