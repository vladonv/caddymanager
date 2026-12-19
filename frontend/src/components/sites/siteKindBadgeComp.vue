<template>
  <span class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium" :class="cls">{{ kind }}</span>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({ kind: { type: String, required: true } })

const cls = computed(() => ({
  global: 'bg-purple-100 text-purple-800',
  snippet: 'bg-amber-100 text-amber-800',
  site: 'bg-blue-100 text-blue-800'
}[props.kind] || 'bg-gray-100 text-gray-700'))
</script>
