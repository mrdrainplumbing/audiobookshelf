const { expect } = require('chai')
const sinon = require('sinon')
const LibraryItemScanner = require('../../../server/scanner/LibraryItemScanner')
const BookScanner = require('../../../server/scanner/BookScanner')
const PodcastScanner = require('../../../server/scanner/PodcastScanner')
const Library = require('../../../server/models/Library')
const Logger = require('../../../server/Logger')
const { LogLevel } = require('../../../server/utils/constants')

describe('LibraryItemScanner automatic matching', () => {
  let library, item, data, scan, match

  beforeEach(() => {
    library = { provider: 'audible', settings: { autoMatchNewBooks: true } }
    data = { mediaType: 'book', libraryFiles: [{}] }
    item = { id: 'book-id', relPath: 'Example', media: {} }
    scan = { addLog: sinon.spy() }
    for (const level of ['info', 'warn', 'error']) sinon.stub(Logger, level)
    match = sinon.stub().resolves({ updated: true, match: { title: 'Selected', author: 'A. Writer', asin: 'B123456789' } })
    sinon.stub(LibraryItemScanner, 'quickMatch').value(match)
    sinon.stub(BookScanner, 'scanNewBookLibraryItem').resolves(item)
  })

  afterEach(() => sinon.restore())

  it('defaults to off and ignores old settings with no flag', async () => {
    for (const settings of [Library.getDefaultLibrarySettingsForMediaType('book'), {}]) {
      await LibraryItemScanner.scanNewLibraryItem(data, { settings }, scan)
    }
    sinon.assert.notCalled(match)
  })

  it('awaits the configured provider before returning the new item for emission', async () => {
    match.callsFake(async (book) => {
      await require('node:timers/promises').setImmediate()
      book.media.title = 'Matched'
      return { updated: true, match: { title: 'Matched' } }
    })
    const result = await LibraryItemScanner.scanNewLibraryItem(data, library, scan)
    sinon.assert.calledOnceWithExactly(match, item, { provider: 'audible', newItem: true, onProviderError: sinon.match.func })
    expect(result.media.title).to.equal('Matched')
    sinon.assert.calledWith(Logger.info, sinon.match('[AutoMatch] Matching "Example"').and(sinon.match('provider=audible')))
    sinon.assert.calledWith(Logger.info, sinon.match('[AutoMatch] Matched "Example"').and(sinon.match('updated=true')))
  })

  it('also matches a book discovered by the folder watcher', async () => {
    sinon.stub(LibraryItemScanner, 'getLibraryItemScanData').resolves(data)
    sinon.stub(BookScanner, 'emitAuthorsNumBooksUpdated').resolves()
    await LibraryItemScanner.scanPotentialNewLibraryItem('/book', library, {}, false)
    sinon.assert.calledWith(Logger.info, sinon.match('Selected').and(sinon.match('A. Writer')).and(sinon.match('B123456789')))
    sinon.assert.calledOnceWithExactly(match, item, { provider: 'audible', newItem: true, onProviderError: sinon.match.func })
  })

  it('does not match failed imports, podcasts or rescans', async () => {
    BookScanner.scanNewBookLibraryItem.resolves(null)
    sinon.stub(PodcastScanner, 'scanNewPodcastLibraryItem').resolves(item)
    sinon.stub(BookScanner, 'rescanExistingBookLibraryItem').resolves()
    await LibraryItemScanner.scanNewLibraryItem(data, library, scan)
    await LibraryItemScanner.scanNewLibraryItem({ mediaType: 'podcast' }, library, scan)
    await LibraryItemScanner.rescanLibraryItemMedia(data, data, library.settings, scan)
    sinon.assert.notCalled(match)
  })

  for (const id of ['Asin', 'Isbn']) {
    it(`respects the ${id} skip setting only when enabled`, async () => {
      item.media[id.toLowerCase()] = '123'
      library.settings['skipMatchingMediaWith' + id] = true
      await LibraryItemScanner.scanNewLibraryItem(data, library, scan)
      sinon.assert.notCalled(match)
      sinon.assert.calledWith(Logger.info, sinon.match('[AutoMatch] Skipped').and(sinon.match(id.toUpperCase())))
      library.settings['skipMatchingMediaWith' + id] = false
      await LibraryItemScanner.scanNewLibraryItem(data, library, scan)
      sinon.assert.calledOnce(match)
    })
  }

  it('preserves the imported item and logs failed or empty searches', async () => {
    match.onFirstCall().rejects(new Error('offline'))
    match.onSecondCall().resolves({ warning: 'no match' })
    for (const [level, message] of [['error', 'offline'], ['warn', 'No match']]) {
      expect(await LibraryItemScanner.scanNewLibraryItem(data, library, scan)).to.equal(item)
      sinon.assert.calledWith(scan.addLog, LogLevel[level.toUpperCase()], sinon.match(message))
      sinon.assert.calledWith(Logger[level], sinon.match(message))
    }
  })

  it('reports the actual selection even when local metadata is preserved', async () => {
    item.media.title = 'Local'
    match.resolves({ updated: false, match: { title: 'Provider title', author: 'Other', asin: 'B123456789' } })
    await LibraryItemScanner.scanNewLibraryItem(data, library, scan)
    const line = Logger.info.lastCall.args[0]
    expect(line).to.include('Matched "Local"').and.include('"Provider title" by Other').and.include('updated=false')
    sinon.assert.calledWith(scan.addLog, LogLevel.INFO, line)
  })

  it('distinguishes failed provider requests from an empty search and allows partial success', async () => {
    match.callsFake(async (_, options) => {
      options.onProviderError({ response: { status: 400 }, message: 'private request URL' })
      options.onProviderError({ response: { status: 400 } })
      return { warning: 'No match' }
    })
    await LibraryItemScanner.scanNewLibraryItem(data, library, scan)
    sinon.assert.calledOnce(Logger.error)
    expect(Logger.error.firstCall.args[0]).to.include('Provider request failures: 2').and.include('HTTP 400').and.not.include('private')
    sinon.assert.notCalled(Logger.warn)
    match.callsFake(async (_, options) => {
      options.onProviderError({ code: 'ETIMEDOUT' })
      return { updated: true, match: { title: 'Recovered' } }
    })
    await LibraryItemScanner.scanNewLibraryItem(data, library, scan)
    sinon.assert.calledWith(Logger.warn, sinon.match('ETIMEDOUT'))
    sinon.assert.calledWith(Logger.info, sinon.match('Recovered'))
  })
})
