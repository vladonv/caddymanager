<template>
  <div>
    <PageTitleComp
      title="Sites"
      :breadcrumbs="[{ name: 'Dashboard', path: '/' }, { name: 'Sites', path: '', active: true }]"
      description="Caddyfile blocks attached to servers. A server in sites mode runs the composition of its enabled sites."
      :primary-button="{ text: 'New site', action: () => openEditor(null) }"
      :additional-buttons="[{ text: isLoading ? 'Refreshing…' : 'Refresh', action: refresh, variant: 'secondary', disabled: isLoading }]"
      :is-loading="isLoading"
    />

    <div v-if="error" class="mb-4 bg-red-50 border border-red-200 rounded-lg p-4 text-red-700">{{ error }}</div>

    <div class="bg-white shadow rounded-lg overflow-hidden">
      <div class="p-3 border-b border-gray-200 flex flex-wrap gap-3 items-center">
        <input v-model="query" type="search" placeholder="Filter by name…"
               class="border border-gray-300 rounded-md px-3 py-1.5 text-sm w-64" />
        <select v-model="kindFilter" class="border border-gray-300 rounded-md px-2 py-1.5 text-sm">
          <option value="">All kinds</option>
          <option value="site">site</option>
          <option value="snippet">snippet</option>
          <option value="global">global</option>
        </select>
        <span class="text-sm text-gray-500">{{ filtered.length }} of {{ sitesStore.sites.length }}</span>
      </div>

      <div v-if="isLoading && !sitesStore.sites.length" class="py-10 flex justify-center">
        <LoadingSpinnerComp caption="Loading sites…" color="gradient" size="medium" />
      </div>
      <div v-else-if="!filtered.length" class="py-10 text-center text-sm text-gray-500">
        No sites{{ sitesStore.sites.length ? ' match the filter' : ' yet. Create one here, or import a Caddyfile from a server page' }}.
      </div>
      <table v-else class="min-w-full text-sm">
        <thead class="bg-gray-50">
          <tr class="text-left text-xs uppercase text-gray-500">
            <th class="py-2 px-4">Kind</th>
            <th class="py-2 px-4">Name</th>
            <th class="py-2 px-4">Servers</th>
            <th class="py-2 px-4 hidden lg:table-cell">Updated</th>
            <th class="py-2 px-4 text-right">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          <tr v-for="s in filtered" :key="s.id" class="hover:bg-gray-50">
            <td class="py-2 px-4"><SiteKindBadgeComp :kind="s.kind" /></td>
            <td class="py-2 px-4">
              <span class="font-medium text-gray-800">{{ s.name }}</span>
              <LockClosedIcon v-if="s.locked" class="inline h-4 w-4 ml-1 text-amber-600" title="Locked" />
              <div v-if="s.description" class="text-xs text-gray-500">{{ s.description }}</div>
            </td>
            <td class="py-2 px-4">
              <span v-if="!s.servers.length" class="text-xs text-gray-400">not attached</span>
              <RouterLink v-for="l in s.servers" :key="l.serverId" :to="`/servers/${l.serverId}`"
                          class="inline-block mr-1 mb-1 px-2 py-0.5 rounded text-xs"
                          :class="l.enabled ? 'bg-green-50 text-green-800 hover:bg-green-100' : 'bg-gray-100 text-gray-500 line-through hover:bg-gray-200'"
                          :title="l.enabled ? 'enabled' : 'disabled on this server'">
                {{ serverName(l.serverId) }}
              </RouterLink>
            </td>
            <td class="py-2 px-4 hidden lg:table-cell text-xs text-gray-500">{{ formatDate(s.updatedAt) }}</td>
            <td class="py-2 px-4 text-right whitespace-nowrap">
              <button class="text-tertiary hover:text-primary mr-3" @click="openEditor(s)">Edit</button>
              <button class="text-gray-500 hover:text-red-600 disabled:opacity-40 disabled:cursor-not-allowed"
                      :disabled="s.locked" :title="s.locked ? 'Locked sites cannot be deleted' : ''"
                      @click="deleteTarget = s">Delete</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <ModalSiteEditorComp v-model="showEditor" :site="editing" @saved="refresh" />
    <ModalConfirmComp
      :model-value="!!deleteTarget"
      title="Delete site"
      :message="deleteTarget ? `Delete &quot;${deleteTarget.name}&quot;${deleteTarget.servers.length ? ` and detach it from ${deleteTarget.servers.length} server(s)` : ''}? Running Caddy configs change only when those servers are applied again.` : ''"
      confirm-text="Delete"
      :error="deleteError"
      :is-processing="isDeleting"
      @update:model-value="v => { if (!v) deleteTarget = null }"
      @confirm="doDelete"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { useNotification } from '@kyvg/vue3-notification'
import { LockClosedIcon } from '@heroicons/vue/24/outline'
import PageTitleComp from '@/components/util/pageTitleComp.vue'
import LoadingSpinnerComp from '@/components/util/loadingSpinnerComp.vue'
import ModalConfirmComp from '@/components/modals/modalConfirmComp.vue'
import SiteKindBadgeComp from '@/components/sites/siteKindBadgeComp.vue'
import ModalSiteEditorComp from '@/components/sites/modalSiteEditorComp.vue'
import { useSitesStore, apiErrorMessage } from '@/stores/sitesStore'
import { useCaddyServersStore } from '@/stores/caddyServersStore'

const sitesStore = useSitesStore()
const serversStore = useCaddyServersStore()
const { notify } = useNotification()

const isLoading = ref(false)
const error = ref('')
const query = ref('')
const kindFilter = ref('')
const showEditor = ref(false)
const editing = ref(null)
const deleteTarget = ref(null)
const deleteError = ref('')
const isDeleting = ref(false)

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return sitesStore.sites.filter(s =>
    (!kindFilter.value || s.kind === kindFilter.value) &&
    (!q || s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q)))
})

function serverName(id) {
  return serversStore.getServerById(id)?.name || `#${id}`
}

function formatDate(d) {
  return d ? new Date(d).toLocaleString() : ''
}

async function refresh() {
  isLoading.value = true
  error.value = ''
  try {
    await Promise.all([sitesStore.fetchSites(), serversStore.fetchServers()])
  } catch (err) {
    error.value = apiErrorMessage(err)
  } finally {
    isLoading.value = false
  }
}

function openEditor(site) {
  editing.value = site
  showEditor.value = true
}

async function doDelete() {
  isDeleting.value = true
  deleteError.value = ''
  try {
    await sitesStore.deleteSite(deleteTarget.value.id)
    notify({ type: 'success', title: 'Site deleted', text: deleteTarget.value.name })
    deleteTarget.value = null
  } catch (err) {
    deleteError.value = apiErrorMessage(err)
  } finally {
    isDeleting.value = false
  }
}

onMounted(refresh)
</script>
