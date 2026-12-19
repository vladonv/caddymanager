<template>
  <div class="bg-white shadow rounded-lg overflow-hidden">
    <div class="p-4 bg-gray-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-medium text-lg flex items-center gap-2">
        <GlobeAltIcon class="h-5 w-5 text-tertiary" />
        Sites
        <span class="px-2 py-0.5 rounded-full text-xs font-medium"
              :class="isSitesMode ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'">
          {{ isSitesMode ? 'sites mode' : 'config mode' }}
        </span>
        <span v-if="server.configDrift === true"
              class="px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800"
              title="The running config differs from the last apply">drift</span>
      </h3>
      <div class="flex flex-wrap gap-2">
        <button :class="btnLight" @click="openEditor(null)">
          <PlusIcon class="h-4 w-4 mr-1" /> New site
        </button>
        <div v-if="attachable.length" class="relative">
          <select :class="[btnLight, 'pr-6 cursor-pointer']" :value="''" @change="attach($event)">
            <option value="">Attach existing…</option>
            <option v-for="s in attachable" :key="s.id" :value="s.id">{{ s.kind === 'site' ? '' : `[${s.kind}] ` }}{{ s.name }}</option>
          </select>
        </div>
        <button :class="btnLight" @click="showImport = true">
          <ArrowDownTrayIcon class="h-4 w-4 mr-1" /> Import Caddyfile
        </button>
        <button class="inline-flex items-center px-3 py-1 text-sm rounded-md text-white bg-primary hover:bg-primary-dark"
                @click="showApply = true">
          <PlayIcon class="h-4 w-4 mr-1" /> Preview &amp; apply
        </button>
      </div>
    </div>

    <div class="p-4 space-y-4">
      <!-- mode -->
      <div v-if="!isSitesMode" class="bg-blue-50 border border-blue-100 rounded-md p-3 text-sm text-gray-700 flex flex-wrap items-center justify-between gap-2">
        <span>
          This server runs one whole configuration (Configurations page). In <b>sites mode</b> its config is
          composed from the sites below instead, and whole configurations can no longer be applied to it.
        </span>
        <button :class="btnLight" @click="confirmMode('sites')">Switch to sites mode</button>
      </div>
      <div v-else class="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
        <span>
          The config of this server is composed from its enabled sites.
          <template v-if="server.lastAppliedAt">Last applied {{ formatDate(server.lastAppliedAt) }}.</template>
          <template v-else>Not applied yet.</template>
        </span>
        <button class="text-xs text-gray-500 hover:text-gray-700 underline" @click="confirmMode('config')">
          Switch back to config mode
        </button>
      </div>

      <div v-if="isSitesMode && server.configDrift === true"
           class="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-2">
        <span>
          <b>Drift:</b> the config Caddy runs now differs from what was applied last
          ({{ formatDate(server.lastAppliedAt) }}). Caddy was probably restarted from its own config file,
          or its config was changed directly. Check “Preview &amp; apply” and apply again.
        </span>
        <button class="inline-flex items-center px-3 py-1 text-sm rounded-md text-white bg-red-600 hover:bg-red-700"
                @click="showApply = true">Review &amp; re-apply</button>
      </div>

      <div v-if="error" class="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-700">{{ error }}</div>

      <div v-if="isLoading && !sites.length" class="py-6 flex justify-center">
        <LoadingSpinnerComp caption="Loading sites…" size="small" />
      </div>

      <div v-else-if="!sites.length" class="text-sm text-gray-500 py-4 text-center">
        No sites attached. Create one, attach an existing one, or import a Caddyfile.
      </div>

      <table v-else class="min-w-full text-sm">
        <thead>
          <tr class="text-left text-xs uppercase text-gray-500 border-b border-gray-200">
            <th class="py-2 pr-3">Enabled</th>
            <th class="py-2 pr-3">Kind</th>
            <th class="py-2 pr-3">Name</th>
            <th class="py-2 pr-3 hidden md:table-cell">Also on</th>
            <th class="py-2 text-right">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          <tr v-for="s in sites" :key="s.id" :class="{ 'opacity-50': !s.enabled }">
            <td class="py-2 pr-3">
              <input type="checkbox" :checked="s.enabled" :disabled="busyId === s.id || (s.locked && s.enabled)"
                     :title="s.locked && s.enabled ? 'Locked sites cannot be disabled' : ''"
                     @change="toggle(s, $event.target.checked)" />
            </td>
            <td class="py-2 pr-3"><SiteKindBadgeComp :kind="s.kind" /></td>
            <td class="py-2 pr-3">
              <span class="font-medium text-gray-800">{{ s.name }}</span>
              <LockClosedIcon v-if="s.locked" class="inline h-4 w-4 ml-1 text-amber-600" title="Locked" />
              <div v-if="s.description" class="text-xs text-gray-500">{{ s.description }}</div>
            </td>
            <td class="py-2 pr-3 hidden md:table-cell text-xs text-gray-500">
              {{ otherServers(s) || '—' }}
            </td>
            <td class="py-2 text-right whitespace-nowrap">
              <button class="text-tertiary hover:text-primary mr-3" @click="openEditor(s)">Edit</button>
              <button class="text-gray-500 hover:text-red-600 disabled:opacity-40 disabled:cursor-not-allowed"
                      :disabled="s.locked" :title="s.locked ? 'Locked sites cannot be detached' : ''"
                      @click="detachTarget = s">Detach</button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="sites.length" class="text-xs text-gray-500">
        Edits are stored here and reach Caddy only with “Preview &amp; apply”.
      </p>
    </div>

    <ModalSiteEditorComp v-model="showEditor" :site="editing" :server-id="serverId" @saved="refresh" />
    <ModalSitesImportComp v-model="showImport" :server-id="serverId" :server-name="server.name" @imported="refresh" />
    <ModalSitesApplyComp v-model="showApply" :server="server" @applied="onApplied" />

    <ModalConfirmComp
      :model-value="!!detachTarget"
      title="Detach site"
      :message="detachTarget ? `Detach &quot;${detachTarget.name}&quot; from ${server.name}? The site itself is kept.` : ''"
      confirm-text="Detach"
      :is-processing="!!busyId"
      @update:model-value="v => { if (!v) detachTarget = null }"
      @confirm="detach"
    />
    <ModalConfirmComp
      :model-value="!!modeTarget"
      :title="modeTarget === 'sites' ? 'Switch to sites mode' : 'Switch to config mode'"
      :message="modeTarget === 'sites'
        ? 'The running Caddy config is not changed now. From now on this server gets its config from its sites (Preview & apply), and applying whole configurations to it is refused. Tip: import its current Caddyfile first, then check Preview — it should report that the running config already matches.'
        : 'The running Caddy config is not changed. Sites stay attached but can no longer be applied; whole configurations can be applied again.'"
      :confirm-text="modeTarget === 'sites' ? 'Switch to sites mode' : 'Switch to config mode'"
      :dangerous="false"
      :error="modeError"
      :is-processing="modeBusy"
      @update:model-value="v => { if (!v) modeTarget = null }"
      @confirm="switchMode"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useNotification } from '@kyvg/vue3-notification'
import { GlobeAltIcon, PlusIcon, ArrowDownTrayIcon, PlayIcon, LockClosedIcon } from '@heroicons/vue/24/outline'
import LoadingSpinnerComp from '@/components/util/loadingSpinnerComp.vue'
import ModalConfirmComp from '@/components/modals/modalConfirmComp.vue'
import SiteKindBadgeComp from './siteKindBadgeComp.vue'
import ModalSiteEditorComp from './modalSiteEditorComp.vue'
import ModalSitesImportComp from './modalSitesImportComp.vue'
import ModalSitesApplyComp from './modalSitesApplyComp.vue'
import { useSitesStore, apiErrorMessage } from '@/stores/sitesStore'
import { useCaddyServersStore } from '@/stores/caddyServersStore'
import apiService from '@/services/apiService'

const props = defineProps({
  serverId: { type: String, required: true }
})

const btnLight = 'inline-flex items-center px-3 py-1 text-sm bg-white border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50'

const sitesStore = useSitesStore()
const serversStore = useCaddyServersStore()
const { notify } = useNotification()

const server = computed(() => serversStore.getServerById(props.serverId) || serversStore.currentServer || { _id: props.serverId, name: '' })
const isSitesMode = computed(() => server.value.mode === 'sites')

const sites = ref([])
const isLoading = ref(false)
const error = ref('')
const busyId = ref(null)
const showEditor = ref(false)
const editing = ref(null)
const showImport = ref(false)
const showApply = ref(false)
const detachTarget = ref(null)
const modeTarget = ref(null)
const modeBusy = ref(false)
const modeError = ref('')

const attachable = computed(() => {
  const attached = new Set(sites.value.map(s => s.id))
  return sitesStore.sites.filter(s => !attached.has(s.id))
})

function serverName(id) {
  return serversStore.getServerById(id)?.name || `#${id}`
}

function otherServers(site) {
  return site.servers
    .filter(l => l.serverId !== props.serverId)
    .map(l => serverName(l.serverId) + (l.enabled ? '' : ' (off)'))
    .join(', ')
}

function formatDate(d) {
  return d ? new Date(d).toLocaleString() : ''
}

async function refresh() {
  isLoading.value = true
  error.value = ''
  try {
    const [serverSites] = await Promise.all([
      sitesStore.fetchServerSites(props.serverId),
      sitesStore.fetchSites()
    ])
    sites.value = serverSites
  } catch (err) {
    error.value = apiErrorMessage(err)
  } finally {
    isLoading.value = false
  }
}

function openEditor(site) {
  editing.value = site ? sitesStore.sites.find(s => s.id === site.id) || site : null
  showEditor.value = true
}

async function withBusy(id, fn, okText) {
  busyId.value = id
  error.value = ''
  try {
    await fn()
    if (okText) notify({ type: 'success', title: okText })
    await refresh()
  } catch (err) {
    error.value = apiErrorMessage(err)
  } finally {
    busyId.value = null
  }
}

function toggle(site, enabled) {
  withBusy(site.id, () => sitesStore.setSiteServer(site.id, props.serverId, enabled))
}

function attach(event) {
  const id = event.target.value
  event.target.value = ''
  if (id) withBusy(id, () => sitesStore.setSiteServer(id, props.serverId, true), 'Site attached')
}

async function detach() {
  const site = detachTarget.value
  await withBusy(site.id, () => sitesStore.removeSiteServer(site.id, props.serverId), 'Site detached')
  detachTarget.value = null
}

function confirmMode(mode) {
  modeError.value = ''
  modeTarget.value = mode
}

async function switchMode() {
  modeBusy.value = true
  modeError.value = ''
  try {
    // directly, not via serversStore.updateServer: that one hides the API's message
    await apiService.put(`/caddy/servers/${props.serverId}`, { mode: modeTarget.value })
    await serversStore.fetchServerById(props.serverId)
    notify({ type: 'success', title: `Switched to ${modeTarget.value} mode` })
    modeTarget.value = null
  } catch (err) {
    modeError.value = apiErrorMessage(err)
  } finally {
    modeBusy.value = false
  }
}

async function onApplied() {
  await serversStore.fetchServerById(props.serverId)
}

onMounted(async () => {
  if (serversStore.servers.length === 0) {
    try { await serversStore.fetchServers() } catch { /* shown elsewhere */ }
  }
  refresh()
})
watch(() => props.serverId, refresh)
// preview re-checks drift on the server side; pick that up when the dialog closes
watch(showApply, (open) => { if (!open) serversStore.fetchServerById(props.serverId) })
</script>

