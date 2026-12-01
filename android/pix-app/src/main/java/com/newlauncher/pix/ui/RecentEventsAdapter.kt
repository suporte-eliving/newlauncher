package com.newlauncher.pix.ui

import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.RecyclerView
import com.newlauncher.pix.R
import com.newlauncher.pix.core.PixNotificationFilter
import com.newlauncher.pix.data.PixEventItem
import com.newlauncher.pix.data.PixEventStatus
import com.newlauncher.pix.databinding.ItemPixEventBinding
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class RecentEventsAdapter : RecyclerView.Adapter<RecentEventsAdapter.EventViewHolder>() {

    private val items = mutableListOf<PixEventItem>()
    private val timeFormatter = SimpleDateFormat("dd/MM HH:mm:ss", Locale("pt", "BR"))

    fun submitList(newItems: List<PixEventItem>) {
        items.clear()
        items.addAll(newItems)
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): EventViewHolder {
        val binding = ItemPixEventBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false,
        )
        return EventViewHolder(binding)
    }

    override fun onBindViewHolder(holder: EventViewHolder, position: Int) {
        holder.bind(items[position])
    }

    override fun getItemCount(): Int = items.size

    inner class EventViewHolder(
        private val binding: ItemPixEventBinding,
    ) : RecyclerView.ViewHolder(binding.root) {

        fun bind(item: PixEventItem) {
            val ctx = binding.root.context
            binding.tvEventBank.text = item.bankName.ifBlank { "Banco" }
            if (item.amountBrl != null && item.amountBrl > 0.0) {
                binding.tvEventAmount.visibility = View.VISIBLE
                binding.tvEventAmount.text = PixNotificationFilter.formatBrl(item.amountBrl)
            } else {
                binding.tvEventAmount.visibility = View.GONE
            }

            binding.tvEventSummary.text = item.summary.ifBlank { "Notificação bancária PIX" }
            binding.tvEventDetail.text = item.detail
            binding.tvEventDetail.visibility = if (item.detail.isNotBlank()) View.VISIBLE else View.GONE
            binding.tvEventTime.text = timeFormatter.format(Date(item.timestampMs))

            binding.tvEventStatusBadge.text = item.status.labelPtBr
            val (bgRes, textColorRes) = when (item.status) {
                PixEventStatus.CONFIRMED -> R.drawable.bg_pill_emerald to R.color.emerald_primary
                PixEventStatus.RECEIVED -> R.drawable.bg_pill_cyan to R.color.cyan_info
                PixEventStatus.IGNORED_OUTGOING -> R.drawable.bg_pill_muted to R.color.text_muted
                PixEventStatus.QUEUED -> R.drawable.bg_pill_amber to R.color.amber_warning
                PixEventStatus.AUTH_ERROR,
                PixEventStatus.SERVER_ERROR,
                -> R.drawable.bg_pill_crimson to R.color.crimson_error
            }
            binding.tvEventStatusBadge.setBackgroundResource(bgRes)
            binding.tvEventStatusBadge.setTextColor(ContextCompat.getColor(ctx, textColorRes))
        }
    }
}
