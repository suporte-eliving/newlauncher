package com.newlauncher.pix.ui

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import com.newlauncher.pix.core.BankEntry
import com.newlauncher.pix.databinding.ItemBankBinding

class BanksAdapter(
    private val onToggleBank: (bankId: String, enabled: Boolean) -> Unit,
) : RecyclerView.Adapter<BanksAdapter.BankViewHolder>() {

    data class BankRow(
        val entry: BankEntry,
        val enabled: Boolean,
    )

    private val rows = mutableListOf<BankRow>()

    fun submitList(newRows: List<BankRow>) {
        rows.clear()
        rows.addAll(newRows)
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): BankViewHolder {
        val binding = ItemBankBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false,
        )
        return BankViewHolder(binding)
    }

    override fun onBindViewHolder(holder: BankViewHolder, position: Int) {
        holder.bind(rows[position])
    }

    override fun getItemCount(): Int = rows.size

    inner class BankViewHolder(
        private val binding: ItemBankBinding,
    ) : RecyclerView.ViewHolder(binding.root) {

        fun bind(row: BankRow) {
            binding.tvBankName.text = row.entry.displayName
            val pkgCount = row.entry.packages.size
            val pkgLabel = if (pkgCount == 1) "1 app" else "$pkgCount apps"
            binding.tvBankMeta.text = "${row.entry.category} · $pkgLabel"

            binding.switchBankEnabled.setOnCheckedChangeListener(null)
            binding.switchBankEnabled.isChecked = row.enabled
            binding.switchBankEnabled.setOnCheckedChangeListener { _, isChecked ->
                onToggleBank(row.entry.id, isChecked)
            }

            binding.root.setOnClickListener {
                binding.switchBankEnabled.isChecked = !binding.switchBankEnabled.isChecked
            }
        }
    }
}
