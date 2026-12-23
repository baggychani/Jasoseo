'use strict';

// 첨부 한 개는 파일명을 확인한 뒤 삭제한다. 지원서도 물어본 뒤 삭제하고, 그 밖의 항목은 버튼을 길게 누른다.
const AttachmentControls = (() => {
  function folder(action) {
    return `<button type="button" class="icon-btn attachment-folder" data-act="${action}" aria-label="폴더 열기" title="폴더 열기">${NAV_I.folder}</button>`;
  }

  function remove(action, name) {
    return `<button type="button" class="attachment-remove" data-act="${action}" data-name="${esc(name)}" aria-label="${esc(name)} 파일 삭제" title="파일 삭제">${NAV_I.trash}</button>`;
  }

  function confirmRemoval(trigger, removeFile) {
    const name = trigger.dataset.name;
    openModal(`
      <div class="modal-head"><h3>첨부파일 삭제</h3>
        <button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button>
      </div>
      <p class="attachment-question"><strong>${esc(name)}</strong> 파일을 휴지통으로 옮길까요?</p>
      <div class="modal-foot">
        <span class="grow"></span>
        <button type="button" class="btn ghost" data-act="modal-close">취소</button>
        <button type="button" class="btn attachment-confirm">삭제</button>
      </div>`);
    const confirm = $('#modal-root .attachment-confirm');
    confirm.previousElementSibling.focus();
    confirm.addEventListener('click', async () => {
      if (confirm.disabled || !confirm.isConnected) return;
      if (!trigger.isConnected) {
        closeModal();
        return toast('목록이 바뀌었습니다. 파일을 다시 선택해 주세요.');
      }
      confirm.disabled = true;
      try {
        await removeFile(name);
        if (confirm.isConnected) closeModal();
        toast('파일을 휴지통으로 옮겼습니다.');
      } catch (e) {
        confirm.disabled = false;
        toast('파일을 지우지 못했습니다. ' + e.message, 'error');
      }
    });
  }

  return { folder, remove, confirmRemoval };
})();
