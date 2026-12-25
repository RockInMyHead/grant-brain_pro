import { parseGispDetails } from '../gisp-details-parser.mjs'

const card = /^https:\/\/gisp\.gov\.ru\/nmp\/measure\/\d+$/
const tabs = {
  requirementsHtml: '/requirement',
  documentsHtml: '/document',
  eventsHtml: '/events',
  procedureHtml: '/stage',
}

export default {
  id: 'gisp-official',
  name: 'ГИСП · официальные карточки',
  url: 'https://gisp.gov.ru/nmp/',
  incremental: true,
  async collect({ get, targets }) {
    const items = []
    const issues = []
    const attempted = []
    for (const target of targets.filter((item) => card.test(item.url)).slice(0, 16)) {
      const { url } = target
      let overviewHtml
      try {
        overviewHtml = await get(url)
      } catch (error) {
        if (!/^HTTP (?:404|410)\b/.test(error.message)) {
          // A host-wide denial or outage should stop the batch without retrying each measure.
          if (!attempted.length) throw error
          issues.push(url + ' ' + error.message)
          break
        }
        attempted.push({ url, error: error.message })
        issues.push(url + ' ' + error.message)
        continue
      }
      const pages = { url, overviewHtml }
      let incomplete = null
      for (const [field, path] of Object.entries(tabs)) {
        try {
          pages[field] = await get(url + path)
        } catch (error) {
          if (/^HTTP (?:404|410)\b/.test(error.message)) continue
          incomplete = error.message
          issues.push(url + path + ' ' + incomplete)
          break
        }
      }
      try {
        const found = parseGispDetails(pages)
        const { title, max, start, deadline, deadlineAt, period, status, evidence, ...details } = found
        items.push({
          key: 'official-details',
          url,
          detailsFor: url,
          authoritative: true,
          title,
          region: target.region,
          regions: target.regions,
          type: target.type,
          max,
          start,
          deadline,
          deadlineAt,
          period,
          status,
          evidence,
          details,
        })
        attempted.push({ url, error: incomplete })
      } catch (error) {
        attempted.push({ url, error: error.message })
        issues.push(url + ' ' + error.message)
      }
      if (incomplete) break
    }
    return { items, issues, attempted }
  },
}
