const DEFAULT_LABEL = 'Details...';
const DEFAULT_DOMAINS = 'redmine.stansup.co.jp';

const labelEl   = document.getElementById('label');
const domainsEl = document.getElementById('domains');
const preview   = document.getElementById('preview');
const status    = document.getElementById('status');

function updatePreview() {
  const lbl = labelEl.value.trim() || DEFAULT_LABEL;
  preview.textContent = `{{collapse(${lbl})\nYour content here...\n}}`;
}

chrome.storage.sync.get(
  { collapseLabel: DEFAULT_LABEL, redmineDomains: DEFAULT_DOMAINS },
  d => {
    labelEl.value = d.collapseLabel;
    domainsEl.value = d.redmineDomains;
    updatePreview();
  }
);

labelEl.addEventListener('input', updatePreview);

document.getElementById('save').addEventListener('click', () => {
  const label = labelEl.value.trim() || DEFAULT_LABEL;
  const domains = domainsEl.value.trim() || DEFAULT_DOMAINS;
  labelEl.value = label;
  domainsEl.value = domains;
  chrome.storage.sync.set(
    { collapseLabel: label, redmineDomains: domains },
    () => {
      updatePreview();
      status.textContent = '✓ Saved';
      setTimeout(() => status.textContent = '', 2000);
    }
  );
});

document.getElementById('reset').addEventListener('click', () => {
  labelEl.value = DEFAULT_LABEL;
  domainsEl.value = DEFAULT_DOMAINS;
  updatePreview();
  chrome.storage.sync.set(
    { collapseLabel: DEFAULT_LABEL, redmineDomains: DEFAULT_DOMAINS },
    () => {
      status.textContent = '✓ Reset';
      setTimeout(() => status.textContent = '', 2000);
    }
  );
});
