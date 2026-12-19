<template>
  <ModalFormComp
    :model-value="modelValue"
    :title="isEdit ? `Edit site: ${site.name}` : 'New site'"
    size="full"
    @update:model-value="close"
  >
    <form class="space-y-4 text-gray-800" @submit.prevent="save">
      <div class="text-sm text-gray-600 bg-blue-50 border border-blue-100 rounded-md p-3">
        One top-level Caddyfile block: a site (<code>example.com { … }</code>), a snippet
        (<code>(name) { … }</code>) or the global options (<code>{ … }</code>, at most one enabled per server).
        Comment lines right above the block are kept with it.
      </div>

      <div>
        <div class="flex items-center justify-between mb-1">
          <label class="block text-sm font-medium text-tertiary">Caddyfile</label>
          <select
            v-if="isEdit && site.history?.length"
            class="text-xs border border-gray-300 rounded-md px-2 py-1 text-gray-700"
            @change="restoreVersion($event)"
          >
            <option value="">Restore a previous version…</option>
            <option v-for="(h, i) in site.history" :key="i" :value="i">
              {{ formatDate(h.replacedAt) }}{{ h.replacedBy ? ` — ${h.replacedBy}` : '' }}
            </option>
          </select>
        </div>
        <div class="border border-gray-300 rounded-md overflow-hidden">
          <AceEditorSubComp
            v-model="form.caddyfile"
            mode="sh"
            :min-lines="12"
            :max-lines="28"
            :error-line="errorLine"
            :error-text="errorMessage"
          />
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label class="block text-sm font-medium text-tertiary mb-1">Name</label>
          <input
            v-model="form.name"
            type="text"
            class="w-full border border-gray-300 rounded-md px-3 py-2 text-sm"
            :placeholder="isEdit ? '' : 'Defaults to the block\'s address list'"
          />
        </div>
        <div>
          <label class="block text-sm font-medium text-tertiary mb-1">Description</label>
          <input v-model="form.description" type="text" class="w-full border border-gray-300 rounded-md px-3 py-2 text-sm" />
        </div>
      </div>

      <label class="flex items-start gap-2 text-sm">
        <input v-model="form.locked" type="checkbox" class="mt-0.5" />
        <span>
          <span class="font-medium">Locked</span>
          <span class="text-gray-500"> — cannot be deleted, disabled or detached (e.g. the block serving this UI)</span>
        </span>
      </label>

      <div>
        <label class="block text-sm font-medium text-tertiary mb-1">Servers</label>
        <div v-if="servers.length === 0" class="text-sm text-gray-500">No servers yet.</div>
        <div v-else class="border border-gray-200 rounded-md divide-y divide-gray-100">
          <div v-for="srv in servers" :key="srv._id" class="flex items-center justify-between px-3 py-2 text-sm">
            <label class="flex items-center gap-2">
              <input v-model="links[srv._id].attached" type="checkbox" />
              <span class="font-medium">{{ srv.name }}</span>
              <span class="text-gray-400">{{ srv.apiUrl }}:{{ srv.apiPort }}</span>
              <span
                class="px-1.5 py-0.5 rounded text-xs"
                :class="srv.mode === 'sites' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'"
              >{{ srv.mode || 'config' }} mode</span>
            </label>
            <label v-if="links[srv._id].attached" class="flex items-center gap-2 text-gray-600">
              <input v-model="links[srv._id].enabled" type="checkbox" />
              enabled
            </label>
          </div>
        </div>
        <p class="mt-1 text-xs text-gray-500">
          Changes reach a server only when its sites are applied (server page → Sites → Preview &amp; apply).
        </p>
      </div>

      <div v-if="errorMessage" class="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-700 whitespace-pre-wrap">
        {{ errorMessage }}
      </div>
    </form>

    <template #footer>
      <button type="button" class="px-4 py-2 text-sm border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50" @click="close">
        Cancel
      </button>
      <button
        type="button"
        class="px-4 py-2 text-sm rounded-md text-white bg-primary hover:bg-primary-dark disabled:opacity-50"
        :disabled="isSaving || !form.caddyfile.trim()"
        @click="save"
      >
        {{ isSaving ? 'Saving…' : (isEdit ? 'Save' : 'Create') }}
      </button>
    </template>
  </ModalFormComp>
</template>

<script setup>
import { ref, reactive, computed, watch } from 'vue'
import { useNotification } from '@kyvg/vue3-notification'
import ModalFormComp from '@/components/modals/modalFormComp.vue'
import AceEditorSubComp from '@/components/util/aceEditorSubComp.vue'
import { useSitesStore, apiErrorMessage } from '@/stores/sitesStore'
import { useCaddyServersStore } from '@/stores/caddyServersStore'

const props = defineProps({
  modelValue: { type: Boolean, required: true },
  // site to edit; null to create
  site: { type: Object, default: null },
  // when creating: attach to this server by default
  serverId: { type: String, default: null },
  initialCaddyfile: { type: String, default: '' }
})
const emit = defineEmits(['update:modelValue', 'saved'])

const sitesStore = useSitesStore()
const serversStore = useCaddyServersStore()
const { notify } = useNotification()

const isEdit = computed(() => !!props.site)
const servers = computed(() => serversStore.servers)
const form = reactive({ caddyfile: '', name: '', description: '', locked: false })
const links = reactive({})
const isSaving = ref(false)
const errorMessage = ref('')
const errorLine = ref(0)

function reset() {
  const s = props.site
  form.caddyfile = s ? s.caddyfile : (props.initialCaddyfile || 'example.com {\n\treverse_proxy 127.0.0.1:8080\n}\n')
  form.name = s ? s.name : ''
  form.description = s ? s.description : ''
  form.locked = s ? s.locked : false
  for (const k of Object.keys(links)) delete links[k]
  for (const srv of servers.value) {
    const l = s?.servers?.find(x => x.serverId === srv._id)
    links[srv._id] = {
      attached: !!l || (!s && srv._id === props.serverId),
      enabled: l ? l.enabled : true
    }
  }
  errorMessage.value = ''
  errorLine.value = 0
}

watch(() => props.modelValue, async (open) => {
  if (!open) return
  if (serversStore.servers.length === 0) {
    try { await serversStore.fetchServers() } catch { /* shown elsewhere */ }
  }
  reset()
}, { immediate: true })

// servers loaded after opening
watch(servers, () => {
  for (const srv of servers.value) {
    if (!links[srv._id]) links[srv._id] = { attached: !props.site && srv._id === props.serverId, enabled: true }
  }
})

function restoreVersion(event) {
  const i = event.target.value
  if (i === '') return
  form.caddyfile = props.site.history[Number(i)].caddyfile
  event.target.value = ''
}

function formatDate(d) {
  return d ? new Date(d).toLocaleString() : ''
}

function close() {
  emit('update:modelValue', false)
}

async function save() {
  isSaving.value = true
  errorMessage.value = ''
  errorLine.value = 0
  const payload = {
    caddyfile: form.caddyfile,
    description: form.description,
    locked: form.locked,
    servers: Object.entries(links)
      .filter(([, l]) => l.attached)
      .map(([serverId, l]) => ({ serverId, enabled: l.enabled }))
  }
  if (form.name.trim()) payload.name = form.name.trim()
  try {
    const saved = isEdit.value
      ? await sitesStore.updateSite(props.site.id, payload)
      : await sitesStore.createSite(payload)
    notify({ type: 'success', title: isEdit.value ? 'Site saved' : 'Site created', text: saved.name })
    emit('saved', saved)
    close()
  } catch (err) {
    errorMessage.value = apiErrorMessage(err)
    errorLine.value = err?.response?.data?.line || 0
  } finally {
    isSaving.value = false
  }
}
</script>
