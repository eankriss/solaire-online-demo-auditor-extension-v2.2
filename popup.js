document.getElementById("open-auditor").addEventListener("click", async () => {
  await chrome.tabs.create({
    url: chrome.runtime.getURL("auditor.html")
  });
  window.close();
});
