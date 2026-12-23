<template>
  <image class="icon" :style="{ width: size + 'px', height: size + 'px' }" :src="src" mode="aspectFit" />
</template>
<script>
const paths = {
  share: 'M15 8l-7 4 7 4M9 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM21 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM21 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  picture: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 17l6-6 4 4 3-3 5 5M17 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  drop: 'M12 2C9 6 5 10 5 14a7 7 0 0 0 14 0c0-4-4-8-7-12ZM8.5 14a3.5 3.5 0 0 0 3.5 3.5',
  box: 'M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  stack: 'm12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  history: 'M3 4v5h5M3 9a9 9 0 1 1 .5 7M12 7v5l3.5 2',
  timer: 'M12 6a8 8 0 1 1 0 16 8 8 0 1 1 0-16ZM12 10v4l3 2M9 2h6M12 2v4M18 8l2-2',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
  file: 'M14 2H6Q4 2 4 4v16q0 2 2 2h12q2 0 2-2V8l-6-6ZM14 2v6h6M8 12h8M8 16h6',
  money: 'M14 2H6Q4 2 4 4v16q0 2 2 2h12q2 0 2-2V8l-6-6ZM14 2v6h6M9 10l3 3 3-3M9 14h6M9 17h6M12 14v5',
  calc: 'M4 4q0-2 2-2h12q2 0 2 2v16q0 2-2 2H6q-2 0-2-2ZM8 7h8M8 12h.1M12 12h.1M16 12h.1M8 17h.1M12 17h.1M16 17h.1',
  sliders: 'M3 6h11m4 0h3M3 12h3m4 0h11M3 18h9m4 0h5M18 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM10 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM16 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  tools: 'M14.6 6.4a5.5 5.5 0 0 0-6.99 7L2.8 18.2a2.1 2.1 0 0 0 3 3L10.6 16.4a5.5 5.5 0 0 0 7-7L14 13l-3-3 3.6-3.6Z',
  gear: 'M9.5 4 10 2h4l.5 2 2 1.2 2-.6 2 3.5-1.5 1.6V12l1.5 1.7-2 3.5-2-.7-2 1.3-.5 2h-4l-.5-2-2-1.3-2 .7-2-3.5L5 12V9.7L3.5 8l2-3.5 2 .6L9.5 4ZM15 11a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  down: 'M6 9l6 6 6-6', right: 'm9 6 6 6-6 6', arrow: 'M4 12h16m-6-6 6 6-6 6',
  minus: 'M5 12h14', plus: 'M5 12h14M12 5v14', close: 'M5 5l14 14M19 5 5 19',
  copy: 'M9 8h10q2 0 2 2v9q0 2-2 2H9q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-2-2-2H5Q3 2 3 4v10q0 2 2 2',
  save: 'M5 3h10l6 6v10q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM7 3v6h9V4M8 21v-7h8v7',
  spark: 'M10 4c1.2 6.2 2.8 7.8 9 9-6.2 1.2-7.8 2.8-9 9-1.2-6.2-2.8-7.8-9-9 6.2-1.2 7.8-2.8 9-9ZM19 2v6m-3-3h6',
  code: 'm7 7-5 5 5 5M17 7l5 5-5 5M14.5 4l-5 16',
  reset: 'm3 4 0 6h6M3.5 10a9 9 0 1 1 1 7',
  help: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 1 1 0-19ZM9 9.4a3 3 0 1 1 4.1 2.7Q12 12.6 12 14M12 17v.1',
  check: 'M4 12l5 5L20 6', trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7'
}
const cache = Object.create(null)

export default {
  props: {
    name: String, size: { type: Number, default: 18 }, color: { type: String, default: '#62718A' }
  },
  computed: {
    src() {
      const key = this.name + this.color
      if (!cache[key]) {
        const svg = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="' +
          paths[this.name] + '" stroke="' + this.color + '" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>'
        const bytes = new Uint8Array(svg.length)
        for (let i = 0; i < svg.length; i++) bytes[i] = svg.charCodeAt(i)
        cache[key] = 'data:image/svg+xml;base64,' + uni.arrayBufferToBase64(bytes.buffer)
      }
      return cache[key]
    }
  }
}
</script>
<style>
.icon { display: inline-block; flex-shrink: 0; vertical-align: middle; }
</style>
