<template>
  <span v-if="server?.mode === 'sites'" class="inline-flex items-center gap-1">
    <span class="inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium bg-green-50 text-green-800 ring-1 ring-inset ring-green-200"
          title="Config composed from its sites">sites</span>
    <span v-if="server.configDrift === true"
          class="inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium bg-red-50 text-red-700 ring-1 ring-inset ring-red-300"
          :title="`The running config differs from the last apply${server.lastAppliedAt ? ` (${new Date(server.lastAppliedAt).toLocaleString()})` : ''}: Caddy was restarted from its own config file or changed directly. Open the server and re-apply its sites.`">
      drift
    </span>
    <span v-else-if="!server.lastAppliedAt"
          class="inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium bg-gray-100 text-gray-600"
          title="Its sites have not been applied yet">not applied</span>
  </span>
</template>

<script setup>
defineProps({ server: { type: Object, default: null } })
</script>
