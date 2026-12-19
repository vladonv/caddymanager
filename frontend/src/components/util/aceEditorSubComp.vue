<template>
  <!-- Simple Ace Editor container -->
  <div class="w-full h-full">
    <div ref="editor" class="w-full h-full"></div>
  </div>
</template>

<script setup>

import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import ace from 'ace-builds/src-noconflict/ace'
import 'ace-builds/src-noconflict/ext-language_tools'
import 'ace-builds/src-noconflict/theme-monokai'
import 'ace-builds/src-noconflict/mode-yaml'
import 'ace-builds/src-noconflict/mode-json'
// no Caddyfile mode in Ace; sh highlights its # comments and quoted strings
import 'ace-builds/src-noconflict/mode-sh'
import 'ace-builds/src-noconflict/mode-text'
import 'ace-builds/src-noconflict/worker-json'
import 'ace-builds/src-noconflict/worker-yaml'

// Set worker paths for Ace (required for linting/autocomplete)
ace.config.set('basePath', '/node_modules/ace-builds/src-noconflict/')
ace.config.set('workerPath', '/node_modules/ace-builds/src-noconflict/')

// Props for basic editor configuration
const props = defineProps({
  modelValue: { type: String, default: '' },
  mode: { type: String, default: 'json', validator: v => ['yaml', 'json', 'sh', 'text'].includes(v) },
  theme: { type: String, default: 'monokai' },
  readOnly: { type: Boolean, default: false },
  minLines: { type: Number, default: 8 },
  maxLines: { type: Number, default: 30 },
  // 1-based line to mark as an error (0 = none)
  errorLine: { type: Number, default: 0 },
  errorText: { type: String, default: '' },
})

const emit = defineEmits(['update:modelValue', 'change'])
const editor = ref(null)
let aceEditor = null

onMounted(() => {
  aceEditor = ace.edit(editor.value)
  aceEditor.setTheme(`ace/theme/${props.theme}`)
  aceEditor.session.setMode(`ace/mode/${props.mode}`)
  aceEditor.setOptions({
    enableBasicAutocompletion: true,
    enableLiveAutocompletion: true,
    showPrintMargin: false,
    minLines: props.minLines,
    maxLines: props.maxLines,
    readOnly: props.readOnly,
  })
  aceEditor.setValue(props.modelValue || '', -1)
  aceEditor.$blockScrolling = Infinity // Suppress scrolling warning
  applyErrorLine()
  aceEditor.on('change', () => {
    const value = aceEditor.getValue()
    emit('update:modelValue', value)
    emit('change', value)
  })
})

// Sync external modelValue changes to Ace
watch(() => props.modelValue, (val) => {
  if (aceEditor && aceEditor.getValue() !== val) {
    aceEditor.setValue(val || '', -1)
  }
})
// Sync mode changes
watch(() => props.mode, (mode) => {
  if (aceEditor) aceEditor.session.setMode(`ace/mode/${mode}`)
})
// Sync theme changes
watch(() => props.theme, (theme) => {
  if (aceEditor) aceEditor.setTheme(`ace/theme/${theme}`)
})
// Error marker (gutter annotation + line highlight)
let errorMarker = null
function applyErrorLine() {
  if (!aceEditor) return
  const session = aceEditor.session
  if (errorMarker !== null) {
    session.removeMarker(errorMarker)
    errorMarker = null
  }
  if (props.errorLine > 0) {
    const Range = ace.require('ace/range').Range
    const row = props.errorLine - 1
    errorMarker = session.addMarker(new Range(row, 0, row, 1), 'ace-error-line', 'fullLine')
    session.setAnnotations([{ row, column: 0, text: props.errorText || 'Error', type: 'error' }])
    aceEditor.scrollToLine(row, true, true, () => {})
  } else {
    session.clearAnnotations()
  }
}
watch(() => [props.errorLine, props.errorText], applyErrorLine)

// Sync readOnly changes
watch(() => props.readOnly, (ro) => {
  if (aceEditor) aceEditor.setReadOnly(ro)
})

onBeforeUnmount(() => {
  if (aceEditor) {
    aceEditor.destroy()
    aceEditor = null
  }
})
</script>

<style>
.ace-error-line {
  position: absolute;
  background: rgba(220, 38, 38, 0.35);
}
</style>
