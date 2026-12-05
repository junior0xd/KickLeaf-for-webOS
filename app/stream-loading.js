(function (root) {
  'use strict';

  function create(template) {
    var screen = null;
    var borrowed = [];

    function borrow(card, selector, destination) {
      var image = card && card.querySelector(selector);
      if (!image || image.hidden || !image.complete || !image.naturalWidth) return false;
      // Reparent the loaded image without assigning a URL, even for uncached resources.
      borrowed.push({ image: image, parent: image.parentNode, next: image.nextSibling });
      destination.appendChild(image);
      return true;
    }

    function cancel() {
      if (!screen) return;
      borrowed.forEach(function (entry) {
        // Match the catalogue's suspension cleanup before returning an image to a retained card.
        entry.image.hidden = true;
        entry.image.removeAttribute('src');
        if (entry.parent.isConnected) {
          entry.parent.insertBefore(entry.image, entry.next?.parentNode === entry.parent ? entry.next : null);
        }
      });
      borrowed = [];
      screen.remove();
      screen = null;
    }

    function start(card, metadata) {
      cancel();
      screen = template.content.firstElementChild.cloneNode(true);
      document.body.appendChild(screen);
      var name = card && card.querySelector('.browse-name');
      var category = card && card.querySelector('.browse-category');
      var nameText = name && name.textContent || metadata && metadata.name || '';
      var categoryText = category && category.textContent || metadata && metadata.category || '';
      var nameLabel = screen.querySelector('.stream-loading-name');
      var categoryLabel = screen.querySelector('.stream-loading-category');
      nameLabel.textContent = nameText;
      nameLabel.hidden = !nameText;
      categoryLabel.textContent = categoryText;
      categoryLabel.hidden = !categoryText;
      screen.querySelector('.stream-loading-identity').hidden = !nameText && !categoryText;

      var avatar = screen.querySelector('.stream-loading-avatar');
      avatar.textContent = nameText.charAt(0).toUpperCase();
      avatar.hidden = !borrow(card, '.browse-avatar img', avatar) && !nameText;
      borrow(card, '.browse-thumbnail img', screen.querySelector('.stream-loading-backdrop'));
    }

    function pending() {
      return !!screen && !screen.classList.contains('stream-loading-exit');
    }

    function finish() {
      if (!pending()) return;
      var current = screen;
      current.classList.add('stream-loading-exit');
      current.setAttribute('aria-hidden', 'true');
      var fade = current.getAnimations().find(function (animation) {
        return animation.animationName === 'stream-loading-fade';
      });
      function release() { if (screen === current) cancel(); }
      if (fade) fade.finished.then(release, release);
      else release();
    }

    return { start: start, finish: finish, cancel: cancel, pending: pending };
  }

  root.KickStreamLoading = { create: create };
}(window));
