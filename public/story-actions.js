import { refreshSavedConditions, saveOnThisDevice } from './saved-conditions.js';
import { shareOrCopy } from './share-action.js';

refreshSavedConditions();

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-story-share], [data-story-copy], [data-story-save]');
  const status = document.getElementById('story-status');
  if (!button || !status) return;
  if ('storySave' in button.dataset) {
    status.textContent = saveOnThisDevice(JSON.parse(button.dataset.storySave)) ? '이 기기에 조건을 저장했어요.' : '이 기기에 저장할 수 없어요.';
  } else if ('storyCopy' in button.dataset) {
    status.textContent = await shareOrCopy({ text: JSON.parse(button.dataset.storyCopy) }, { useShare: false });
  } else {
    status.textContent = await shareOrCopy({ title: document.title, text: '', url: location.origin + location.pathname });
  }
});
