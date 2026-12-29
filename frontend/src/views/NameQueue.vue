<template>
  <div class="outer">
    <h2>Name Queue</h2>
    <a class="text-button" :href="TEXT_NUMBER_SMS" @click="trackTextClick">
      Text your first name to {{ TEXT_NUMBER_DISPLAY }}
    </a>
    <div class="intro-text">
      Your name shows up below the clock right away and on the big grid over the front door every
      8&ndash;12 minutes. Names will be displayed {{ nameEstimates.message }}. (Estimate isn't
      perfect)
      <a :href="techUrl('text-message')">How it works</a>
    </div>
    <div class="alert" v-bind:class="errorClass" role="alert">
      Names in Green will be next song.
    </div>

    <div v-if="allNames.length === 0" class="alert alert-warning">
      No names waiting. Text yours now and it will be first!
    </div>

    <div class="names">
      <ol v-if="queuedNames.length > 0" class="name-list">
        <li
          v-for="name in queuedNames"
          v-bind:key="name.id"
          v-bind:class="{ name: true, next: name.type === 'READY' }"
        >
          <div class="row">
            <div class="col-6">{{ name.name }}</div>
            <div class="col-6">{{ secondsPast(name.ts) }}</div>
          </div>
        </li>
      </ol>

      <template v-if="lowNames.length > 0">
        <div class="new-names">
          <strong>&#11014; New names go here</strong>
          Text yours now and it will be shown before the names below.
        </div>
        <div class="low-heading">Shown when there&rsquo;s room</div>
        <ul class="name-list">
          <li v-for="name in lowNames" v-bind:key="name.id" class="name low">
            <div class="row">
              <div class="col-6">{{ name.name }}</div>
              <div class="col-6">{{ secondsPast(name.ts) }}</div>
            </div>
          </li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { displayStore } from '@/stores/display'
import { trackEvent } from '@/analytics'
import { TEXT_NUMBER_DISPLAY, TEXT_NUMBER_SMS, techUrl } from '@/lib/site'
const display = displayStore()
const { allNames, nameEstimates } = storeToRefs(display)
// Low priority names wait behind everything else, including names not yet sent.
const queuedNames = computed(() => allNames.value.filter((n) => n.type !== 'LOW'))
const lowNames = computed(() => allNames.value.filter((n) => n.type === 'LOW'))

const trackTextClick = function () {
  trackEvent('text_name_click', { source: 'names' })
}

const secondsPast = function (ts) {
  var d = new Date()
  var seconds = d.getTime() / 1000

  var diff = Math.floor(seconds - ts)
  let msg = ''
  if (diff < 90) {
    msg = ' (' + diff + ' sec)'
  } else {
    diff = Math.round(diff / 60)
    msg = ' (' + diff + ' min)'
  }

  return msg
}

const errorClass = computed(() => {
  return {
    'alert-success': true,
    'd-none': display.currentSong.nameStatus != 'READY',
  }
})
</script>

<style scoped>
.text-button {
  display: inline-block;
  margin: 4px 10px 12px;
  padding: 10px 18px;
  border-radius: 22px;
  background: darkgreen;
  color: white;
  font-size: 1.1em;
}

.names {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.name {
  width: 300px;
  max-width: 100%;
  text-align: left;
  color: #f0f0f0;
}

.name.next {
  color: #4cd471;
}

.name.low {
  color: #a0a0a0;
  font-size: 0.9em;
  font-style: italic;
}

.new-names {
  width: 332px;
  max-width: calc(100% - 16px);
  margin: 4px 0 14px;
  padding: 10px 14px;
  border: 1px solid #4cd471;
  border-radius: 10px;
  background: #16301d;
  color: #d9f5e0;
  font-size: 0.93em;
}

.new-names strong {
  display: block;
  font-weight: 700;
  font-size: 1.15em;
}

.low-heading {
  width: 332px;
  max-width: 100%;
  margin-bottom: 4px;
  padding-left: 2rem;
  color: #a0a0a0;
  font-size: 0.9em;
  text-align: left;
}
</style>
