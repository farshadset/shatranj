const ENABLED_KEY = 'layoutEditor:enabled'
const STORAGE_PREFIX = 'layoutEditor:v1:'

const enabledInput = document.getElementById('enabled')
const statusText = document.getElementById('status')

let statusTimer = null
function setStatus(message) {
  statusText.textContent = message
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = setTimeout(() => {
    statusText.textContent = ''
  }, 3000)
}

async function readEnabled() {
  const value = (await chrome.storage.local.get(ENABLED_KEY))[ENABLED_KEY]
  enabledInput.checked = value !== false
}

enabledInput.addEventListener('change', async () => {
  await chrome.storage.local.set({ [ENABLED_KEY]: enabledInput.checked })
  setStatus(enabledInput.checked ? 'اکستنشن روشن شد' : 'اکستنشن خاموش شد')
})

document.getElementById('reset-page').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab || tab.id === undefined) {
    setStatus('تب فعالی پیدا نشد')
    return
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'layoutEditor:reset' })
    setStatus('این صفحه به حالت قبل برگشت')
  } catch {
    setStatus('در این صفحه چیزی برای برگرداندن نیست')
  }
})

document.getElementById('reset-all').addEventListener('click', async () => {
  const all = await chrome.storage.local.get(null)
  const keys = Object.keys(all).filter((key) => key.startsWith(STORAGE_PREFIX))
  if (keys.length) await chrome.storage.local.remove(keys)
  setStatus(keys.length ? 'تغییرات همهٔ صفحه‌ها پاک شد' : 'چیزی ذخیره نشده است')
})

void readEnabled()
