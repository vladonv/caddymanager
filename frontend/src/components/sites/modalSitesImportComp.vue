<template>
  <ModalFormComp
    :model-value="modelValue"
    :title="`Import Caddyfile into ${serverName}`"
    size="full"
    @update:model-value="close"
  >
    <div class="space-y-4 text-gray-800">
      <p class="text-sm text-gray-600">
        Paste a Caddyfile (e.g. the server's <code>/etc/caddy/Caddyfile</code>). Every top-level block
        becomes a site attached to this server. Statements outside blocks (such as a top-level
        <code>import</code>) are not supported.
      </p>

      <div class="border border-gray-300 rounded-md overflow-hidden">
        <AceEditorSubComp
          v-model="caddyfile"
          mode="sh"
          :min-lines="12"
          :max-lines="24"
          :error-line="errorLine"
          :error-text="errorMessage"
        />
      </div>

      <div v-if="blocks.length" class="border border-gray-200 rounded-md">
        <div class="px-3 py-2 bg-gray-50 text-sm font-medium text-tertiary border-b border-gray-200">
          {{ blocks.length }} block{{ blocks.length > 1 ? 's' : '' }} found
        </div>
        <div v-for="(b, i) in blocks" :key="i" class="flex items-center gap-3 px-3 py-2 text-sm border-b border-gray-100 last:border-0">
          <SiteKindBadgeComp :kind="b.kind" />
          <span class="font-medium">{{ b.name }}</span>
          <span class="text-gray-400 text-xs">lines {{ b.startLine }}–{{ b.endLine }}</span>
        </div>
      </div>

      <label class="flex items-center gap-2 text-sm">
        <input v-model="enabled" type="checkbox" />
        Enable the imported sites on this server
      </label>

      <div v-if="errorMessage" class="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-700 whitespace-pre-wrap">
        {{ errorMessage }}
      </div>
    </div>

    <template #footer>
      <button type="button" class="px-4 py-2 text-sm border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50" @click="close">
        Cancel
      </button>
      <button
        type="button"
        class="px-4 py-2 text-sm rounded-md border border-tertiary text-tertiary hover:bg-blue-50 disabled:opacity-50"
        :disabled="isBusy || !caddyfile.trim()"
        @click="analyze"
      >
        Analyze
      </button>
      <button
        type="button"
        class="px-4 py-2 text-sm rounded-md text-white bg-primary hover:bg-primary-dark disabled:opacity-50"
        :disabled="isBusy || !blocks.length || analyzedText !== caddyfile"
        :title="analyzedText !== caddyfile ? 'Analyze the current text first' : ''"
        @click="doImport"
      >
        Import {{ blocks.length || '' }}
      </button>
    </template>
  </ModalFormComp>
</template>

<script setup>
import { ref, watch } from 'vue'
import { useNotification } from '@kyvg/vue3-notification'
import ModalFormComp from '@/components/modals/modalFormComp.vue'
import AceEditorSubComp from '@/components/util/aceEditorSubComp.vue'
import SiteKindBadgeComp from './siteKindBadgeComp.vue'
import { useSitesStore, apiErrorMessage } from '@/stores/sitesStore'

const props = defineProps({
  modelValue: { type: Boolean, required: true },
  serverId: { type: String, required: true },
  serverName: { type: String, default: 'server' }
})
const emit = defineEmits(['update:modelValue', 'imported'])

const sitesStore = useSitesStore()
const { notify } = useNotification()

const caddyfile = ref('')
const analyzedText = ref(null)
const blocks = ref([])
const enabled = ref(true)
const isBusy = ref(false)
const errorMessage = ref('')
const errorLine = ref(0)

watch(() => props.modelValue, (open) => {
  if (!open) return
  caddyfile.value = ''
  analyzedText.value = null
  blocks.value = []
  enabled.value = true
  errorMessage.value = ''
  errorLine.value = 0
})

function close() {
  emit('update:modelValue', false)
}

function setError(err) {
  errorMessage.value = apiErrorMessage(err)
  errorLine.value = err?.response?.data?.line || 0
}

async function analyze() {
  isBusy.value = true
  errorMessage.value = ''
  errorLine.value = 0
  blocks.value = []
  try {
    const text = caddyfile.value
    const result = await sitesStore.importCaddyfile(props.serverId, text, { dryRun: true })
    blocks.value = result.blocks
    analyzedText.value = text
  } catch (err) {
    setError(err)
  } finally {
    isBusy.value = false
  }
}

async function doImport() {
  isBusy.value = true
  errorMessage.value = ''
  try {
    const result = await sitesStore.importCaddyfile(props.serverId, caddyfile.value, { enabled: enabled.value })
    notify({ type: 'success', title: 'Imported', text: `${result.sites.length} site(s) attached to ${props.serverName}` })
    emit('imported', result.sites)
    close()
  } catch (err) {
    setError(err)
  } finally {
    isBusy.value = false
  }
}
</script>
