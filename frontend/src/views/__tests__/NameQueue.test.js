import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { displayStore } from '@/stores/display'
import NameQueue from '../NameQueue.vue'

const mountWith = (types) => {
  displayStore().nameQueue = types.map((type, i) => ({
    id: i + 1,
    name: `${type}${i}`,
    ts: 0,
    type,
  }))
  return mount(NameQueue)
}

describe('NameQueue', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('puts low priority names in their own list below the new names box', () => {
    const w = mountWith(['READY', 'NORMAL', 'LOW'])
    expect(w.findAll('ol li').map((li) => li.classes('next'))).toEqual([true, false])
    expect(w.findAll('ul li')).toHaveLength(1)
    expect(w.find('ul li').text()).toContain('LOW2')
    const html = w.html()
    expect(html.indexOf('NORMAL1')).toBeLessThan(html.indexOf('New names go here'))
    expect(html.indexOf('New names go here')).toBeLessThan(html.indexOf('LOW2'))
  })

  it('shows no box when there are no low priority names', () => {
    const w = mountWith(['NORMAL'])
    expect(w.find('.new-names').exists()).toBe(false)
    expect(w.text()).not.toContain('No names waiting')
  })

  it('shows the box without a numbered list when only low priority names wait', () => {
    const w = mountWith(['LOW'])
    expect(w.find('ol').exists()).toBe(false)
    expect(w.find('.new-names').exists()).toBe(true)
  })

  it('invites a text when the queue is empty', () => {
    const w = mountWith([])
    expect(w.text()).toContain('No names waiting')
    expect(w.find('.new-names').exists()).toBe(false)
  })
})
