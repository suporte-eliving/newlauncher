package com.tvguard.launcher.ui

import android.app.Dialog
import android.content.Context
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.TextView
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.tvguard.launcher.R
import com.tvguard.launcher.core.LaunchableApp
import com.tvguard.launcher.databinding.DialogMoreAppsBinding
import com.tvguard.launcher.system.AppIconCache

class MoreAppsDialog(
    context: Context,
    private val apps: List<LaunchableApp>,
    private val iconCache: AppIconCache,
    private val onLaunchApp: (LaunchableApp) -> Unit
) : Dialog(context, R.style.Theme_TVGuardDialog) {

    init {
        val binding = DialogMoreAppsBinding.inflate(LayoutInflater.from(context))
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        binding.btnCloseMoreApps.setOnClickListener { dismiss() }

        if (apps.isEmpty()) {
            binding.rvMoreApps.visibility = View.GONE
            binding.tvMoreAppsEmpty.visibility = View.VISIBLE
            binding.btnCloseMoreApps.requestFocus()
        } else {
            binding.rvMoreApps.layoutManager = GridLayoutManager(context, 4)
            binding.rvMoreApps.adapter = MoreAppsAdapter(apps, iconCache) { app ->
                dismiss()
                onLaunchApp(app)
            }
            binding.rvMoreApps.post {
                binding.rvMoreApps.findViewHolderForAdapterPosition(0)?.itemView?.requestFocus()
                    ?: binding.btnCloseMoreApps.requestFocus()
            }
        }
    }

    private class MoreAppsAdapter(
        private val items: List<LaunchableApp>,
        private val iconCache: AppIconCache,
        private val onClick: (LaunchableApp) -> Unit
    ) : RecyclerView.Adapter<MoreAppsAdapter.Holder>() {

        class Holder(view: View) : RecyclerView.ViewHolder(view) {
            val icon: ImageView = view.findViewById(R.id.ivAppIcon)
            val label: TextView = view.findViewById(R.id.tvAppLabel)
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
            val v = LayoutInflater.from(parent.context).inflate(R.layout.item_more_app, parent, false)
            FocusHelper.attachFocusScale(v, focusedScale = 1.04f, focusedElevationPx = 8f)
            return Holder(v)
        }

        override fun onBindViewHolder(holder: Holder, position: Int) {
            val app = items[position]
            holder.label.text = app.label
            holder.icon.setImageResource(R.drawable.ic_grid_apps)
            holder.itemView.tag = app.packageName
            iconCache.loadIcon(app.packageName) { bmp ->
                if (holder.itemView.tag == app.packageName && bmp != null) {
                    holder.icon.setImageBitmap(bmp)
                }
            }
            holder.itemView.setOnClickListener { onClick(app) }
        }

        override fun getItemCount(): Int = items.size
    }
}
