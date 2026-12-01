package com.newlauncher.pix.ui

import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.LinearLayoutManager
import com.newlauncher.pix.core.BrazilianBanksCatalog
import com.newlauncher.pix.core.PixNotificationFilter
import com.newlauncher.pix.data.PixPreferencesStore
import com.newlauncher.pix.databinding.ActivityBanksBinding

class BanksActivity : AppCompatActivity() {

    private lateinit var binding: ActivityBanksBinding
    private lateinit var prefsStore: PixPreferencesStore
    private lateinit var adapter: BanksAdapter
    private var currentQuery: String = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityBanksBinding.inflate(layoutInflater)
        setContentView(binding.root)

        prefsStore = PixPreferencesStore(this)
        adapter = BanksAdapter { bankId, enabled ->
            prefsStore.setBankEnabled(bankId, enabled)
            updateSummaryHeader()
        }

        binding.rvBanks.layoutManager = LinearLayoutManager(this)
        binding.rvBanks.adapter = adapter

        binding.btnBack.setOnClickListener { finish() }

        binding.btnEnableAllBanks.setOnClickListener {
            prefsStore.enableAllBanks()
            prefsStore.setUniversalModeEnabled(true)
            binding.switchUniversalMode.isChecked = true
            renderList()
            updateSummaryHeader()
        }

        binding.switchUniversalMode.isChecked = prefsStore.isUniversalModeEnabled()
        binding.switchUniversalMode.setOnCheckedChangeListener { _, isChecked ->
            prefsStore.setUniversalModeEnabled(isChecked)
            updateSummaryHeader()
        }

        binding.inputSearchBank.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                currentQuery = s?.toString().orEmpty()
                renderList()
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })

        renderList()
        updateSummaryHeader()
    }

    private fun renderList() {
        val enabledIds = prefsStore.getEnabledBankIds()
        val normalizedQuery = PixNotificationFilter.stripAccentsLower(currentQuery.trim())
        val filtered = BrazilianBanksCatalog.BANKS.filter { bank ->
            if (normalizedQuery.isEmpty()) {
                true
            } else {
                PixNotificationFilter.stripAccentsLower(bank.displayName).contains(normalizedQuery) ||
                    PixNotificationFilter.stripAccentsLower(bank.category).contains(normalizedQuery) ||
                    bank.packages.any { it.lowercase().contains(normalizedQuery) }
            }
        }
        adapter.submitList(
            filtered.map { bank ->
                BanksAdapter.BankRow(
                    entry = bank,
                    enabled = enabledIds.contains(bank.id),
                )
            },
        )
    }

    private fun updateSummaryHeader() {
        val activeCount = prefsStore.getEnabledBanksCount()
        val total = BrazilianBanksCatalog.BANK_COUNT
        val universalTag = if (prefsStore.isUniversalModeEnabled()) " · Modo Universal ligado" else ""
        binding.tvBanksSummary.text = "$activeCount de $total ativos$universalTag"
    }
}
