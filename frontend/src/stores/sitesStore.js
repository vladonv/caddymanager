import { defineStore } from 'pinia'
import { ref } from 'vue'
import apiService from '../services/apiService'

/** Message from an API error response (sites API puts it in .message). */
export function apiErrorMessage(err, fallback = 'Request failed') {
  return err?.response?.data?.message || err?.response?.data?.error || err?.message || fallback
}

/**
 * Sites: Caddyfile blocks (global options, snippets, sites) attached to
 * servers. A server in "sites" mode runs the composition of its enabled sites.
 */
export const useSitesStore = defineStore('sites', () => {
  const sites = ref([])
  const isLoading = ref(false)
  const error = ref(null)

  async function run(fn) {
    isLoading.value = true
    error.value = null
    try {
      return await fn()
    } catch (err) {
      error.value = apiErrorMessage(err)
      throw err
    } finally {
      isLoading.value = false
    }
  }

  function upsert(site) {
    const i = sites.value.findIndex(s => s.id === site.id)
    if (i === -1) sites.value.push(site)
    else sites.value[i] = site
    return site
  }

  const fetchSites = () => run(async () => {
    const { data } = await apiService.get('/sites')
    sites.value = data.data
    return sites.value
  })

  const fetchSite = (id) => run(async () => upsert((await apiService.get(`/sites/${id}`)).data.data))

  const createSite = (payload) => run(async () => upsert((await apiService.post('/sites', payload)).data.data))

  const updateSite = (id, payload) => run(async () => upsert((await apiService.put(`/sites/${id}`, payload)).data.data))

  const deleteSite = (id) => run(async () => {
    await apiService.delete(`/sites/${id}`)
    sites.value = sites.value.filter(s => s.id !== id)
  })

  const setSiteServer = (siteId, serverId, enabled) => run(async () =>
    upsert((await apiService.put(`/sites/${siteId}/servers/${serverId}`, { enabled })).data.data))

  const removeSiteServer = (siteId, serverId) => run(async () =>
    upsert((await apiService.delete(`/sites/${siteId}/servers/${serverId}`)).data.data))

  /** Sites attached to a server, each with `enabled` for that server. */
  const fetchServerSites = (serverId) => run(async () =>
    (await apiService.get(`/caddy/servers/${serverId}/sites`)).data.data)

  const previewServer = (serverId) => run(async () =>
    (await apiService.get(`/caddy/servers/${serverId}/sites/preview`)).data.data)

  const applyServer = (serverId, { force = false } = {}) => run(async () =>
    (await apiService.post(`/caddy/servers/${serverId}/sites/apply`, { force })).data.data)

  const importCaddyfile = (serverId, caddyfile, { dryRun = false, enabled = true } = {}) => run(async () => {
    const result = (await apiService.post(`/caddy/servers/${serverId}/sites/import`, { caddyfile, dryRun, enabled })).data.data
    if (!result.dryRun) result.sites.forEach(upsert)
    return result
  })

  return {
    sites, isLoading, error,
    fetchSites, fetchSite, createSite, updateSite, deleteSite,
    setSiteServer, removeSiteServer,
    fetchServerSites, previewServer, applyServer, importCaddyfile
  }
})
