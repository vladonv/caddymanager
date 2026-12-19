<template>
  <ModalFormComp
    :model-value="modelValue"
    :title="`Preview & apply: ${server?.name || ''}`"
    size="full"
    @update:model-value="close"
  >
    <div class="space-y-4 text-gray-800">
      <div v-if="isLoading" class="py-10 flex justify-center">
        <LoadingSpinnerComp caption="Composing and adapting…" color="gradient" size="medium" />
      </div>

      <div v-else-if="loadError" class="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-700">
        {{ loadError }}
      </div>

      <template v-else-if="preview">
        <!-- status -->
        <div class="flex flex-wrap gap-2 text-sm">
          <span v-if="preview.mode !== 'sites'" class="px-2 py-1 rounded-md bg-amber-100 text-amber-800">
            Server is in "{{ preview.mode }}" mode — switch it to sites mode to apply
          </span>
          <span v-if="preview.sites.length === 0" class="px-2 py-1 rounded-md bg-amber-100 text-amber-800">
            No enabled sites
          </span>
          <span v-if="preview.inSync === true" class="px-2 py-1 rounded-md bg-green-100 text-green-800">
            Running config already matches
          </span>
          <span v-else-if="preview.inSync === false" class="px-2 py-1 rounded-md bg-blue-100 text-blue-800">
            Applying changes the running config: +{{ diff.added }} −{{ diff.removed }} lines
          </span>
          <span v-if="preview.driftFromLastApplied === true" class="px-2 py-1 rounded-md bg-red-100 text-red-800"
                title="The running config differs from what CaddyManager applied last (e.g. Caddy restarted from its Caddyfile, or someone changed it directly)">
            Drift: running config changed since the last apply ({{ formatDate(preview.lastAppliedAt) }})
          </span>
          <span v-else-if="preview.lastAppliedAt" class="px-2 py-1 rounded-md bg-gray-100 text-gray-700">
            Last applied {{ formatDate(preview.lastAppliedAt) }}
          </span>
        </div>

        <!-- adapt error -->
        <div v-if="preview.error" class="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-700">
          <div class="font-medium mb-1">Caddy cannot adapt the composed Caddyfile</div>
          <div class="whitespace-pre-wrap">{{ preview.error.message }}</div>
        </div>

        <div v-if="preview.warnings?.length" class="bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800">
          <div v-for="(w, i) in preview.warnings" :key="i">
            <span v-if="w.name">{{ w.kind }} "{{ w.name }}", line {{ w.line }}: </span>{{ w.message }}
          </div>
        </div>

        <!-- sites in the composition -->
        <div class="flex flex-wrap gap-2 text-xs">
          <span v-for="s in preview.sites" :key="s.siteId" class="inline-flex items-center gap-1 border border-gray-200 rounded px-2 py-1">
            <SiteKindBadgeComp :kind="s.kind" /> {{ s.name }}
          </span>
        </div>

        <!-- tabs -->
        <div class="border-b border-gray-200 flex gap-4 text-sm">
          <button v-for="t in tabs" :key="t.id" type="button"
                  class="py-2 -mb-px border-b-2"
                  :class="tab === t.id ? 'border-primary text-primary font-medium' : 'border-transparent text-gray-500 hover:text-gray-700'"
                  @click="tab = t.id">{{ t.label }}</button>
        </div>

        <div v-if="tab === 'caddyfile'" class="border border-gray-300 rounded-md overflow-hidden">
          <AceEditorSubComp
            :model-value="preview.caddyfile"
            mode="sh"
            read-only
            :min-lines="10"
            :max-lines="30"
            :error-line="composedErrorLine"
            :error-text="preview.error?.message || ''"
          />
        </div>

        <div v-else-if="tab === 'diff'">
          <div v-if="!preview.config" class="text-sm text-gray-500">No new config to compare.</div>
          <div v-else-if="diff.lines.length === 0" class="text-sm text-gray-500">No differences.</div>
          <pre v-else class="text-xs font-mono bg-gray-900 text-gray-100 rounded-md p-3 overflow-auto max-h-[28rem]"><div
            v-for="(l, i) in diff.lines" :key="i"
            :class="{ 'text-green-300 bg-green-900/40': l.type === '+', 'text-red-300 bg-red-900/40': l.type === '-', 'text-gray-500 italic': l.type === '…' }"
          >{{ l.type === '…' ? l.text : `${l.type} ${l.text}` }}</div></pre>
          <p class="mt-1 text-xs text-gray-500">− running config, + config after apply (keys sorted).</p>
        </div>

        <div v-else-if="tab === 'json'" class="border border-gray-300 rounded-md overflow-hidden">
          <AceEditorSubComp :model-value="newJson" mode="json" read-only :min-lines="10" :max-lines="30" />
        </div>

        <!-- admin address guard -->
        <div v-if="adminConflict" class="bg-amber-50 border border-amber-300 rounded-md p-3 text-sm text-amber-900">
          <div class="font-medium mb-1">Admin API address would change</div>
          <div class="whitespace-pre-wrap">{{ adminConflict.message }}</div>
          <div class="mt-2">
            Usually the fix is a global options block with
            <code>admin {{ adminConflict.adminBefore }}</code> attached to this server.
          </div>
        </div>

        <div v-if="applyError" class="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-700 whitespace-pre-wrap">
          {{ applyError }}
        </div>
      </template>
    </div>

    <template #footer>
      <button type="button" class="px-4 py-2 text-sm border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50" @click="close">
        Close
      </button>
      <button type="button" class="px-4 py-2 text-sm rounded-md border border-tertiary text-tertiary hover:bg-blue-50 disabled:opacity-50"
              :disabled="isLoading || isApplying" @click="load">
        Refresh
      </button>
      <button v-if="adminConflict" type="button"
              class="px-4 py-2 text-sm rounded-md text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50"
              :disabled="isApplying" @click="apply(true)">
        Apply anyway
      </button>
      <button v-else type="button"
              class="px-4 py-2 text-sm rounded-md text-white bg-primary hover:bg-primary-dark disabled:opacity-50"
              :disabled="!canApply || isApplying" @click="apply(false)">
        {{ isApplying ? 'Applying…' : 'Apply' }}
      </button>
    </template>
  </ModalFormComp>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import { useNotification } from '@kyvg/vue3-notification'
import ModalFormComp from '@/components/modals/modalFormComp.vue'
import AceEditorSubComp from '@/components/util/aceEditorSubComp.vue'
import LoadingSpinnerComp from '@/components/util/loadingSpinnerComp.vue'
import SiteKindBadgeComp from './siteKindBadgeComp.vue'
import { useSitesStore, apiErrorMessage } from '@/stores/sitesStore'
import { canonicalPretty, lineDiff } from '@/services/lineDiff'

const props = defineProps({
  modelValue: { type: Boolean, required: true },
  server: { type: Object, default: null }
})
const emit = defineEmits(['update:modelValue', 'applied'])

const sitesStore = useSitesStore()
const { notify } = useNotification()

const preview = ref(null)
const isLoading = ref(false)
const isApplying = ref(false)
const loadError = ref('')
const applyError = ref('')
const adminConflict = ref(null)
const tab = ref('diff')
const tabs = [
  { id: 'diff', label: 'Changes' },
  { id: 'caddyfile', label: 'Composed Caddyfile' },
  { id: 'json', label: 'New JSON' }
]

const newJson = computed(() => (preview.value?.config ? JSON.stringify(preview.value.config, null, 2) : ''))
const diff = computed(() => {
  if (!preview.value?.config) return { lines: [], added: 0, removed: 0 }
  return lineDiff(canonicalPretty(preview.value.running), canonicalPretty(preview.value.config))
})
const composedErrorLine = computed(() => {
  const loc = preview.value?.error?.location
  if (!loc?.siteId) return loc?.line || 0
  const seg = preview.value.sites.find(s => s.siteId === loc.siteId)
  return seg ? seg.startLine + loc.line - 1 : 0
})
const canApply = computed(() => preview.value && preview.value.mode === 'sites' &&
  preview.value.sites.length > 0 && !preview.value.error && !isLoading.value)

function formatDate(d) {
  return d ? new Date(d).toLocaleString() : ''
}

async function load() {
  if (!props.server) return
  isLoading.value = true
  loadError.value = ''
  applyError.value = ''
  adminConflict.value = null
  try {
    preview.value = await sitesStore.previewServer(props.server._id)
    tab.value = preview.value.error ? 'caddyfile' : 'diff'
  } catch (err) {
    loadError.value = apiErrorMessage(err)
  } finally {
    isLoading.value = false
  }
}

watch(() => props.modelValue, (open) => { if (open) load() })

function close() {
  emit('update:modelValue', false)
}

async function apply(force) {
  isApplying.value = true
  applyError.value = ''
  try {
    const result = await sitesStore.applyServer(props.server._id, { force })
    notify({ type: 'success', title: 'Applied', text: `${result.sites.length} block(s) loaded into ${props.server.name}` })
    emit('applied', result)
    await load()
  } catch (err) {
    const data = err?.response?.data
    if (err?.response?.status === 409 && data?.adminBefore) {
      adminConflict.value = data
    } else {
      applyError.value = apiErrorMessage(err)
    }
  } finally {
    isApplying.value = false
  }
}
</script>
