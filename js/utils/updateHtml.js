// Makes the inside of `container` look like `html`, like innerHTML does, but keeps
// the elements that are still there.
//
// A form that is rebuilt after each change loses the first click or tap after
// typing: leaving the field saves it, and the button under the finger is replaced
// before the finger is lifted. The keyboard focus is lost with it.
//
// An element is kept if it has the same data-key as before, wherever it is now, or
// if it is the next one of the same tag, class and data-action. Listeners stay on
// what is kept, so add them only to elements that are new.
export function updateHtml(container, html) {
    const template = document.createElement("template");
    template.innerHTML = html;

    const focused = document.activeElement;
    updateChildren(container, template.content);

    // Moving an element takes the focus away from what is in it.
    if (focused !== document.activeElement && container.contains(focused)) {
        focused.focus({ preventScroll: true });
    }
}

const keyOf = (node) => node.dataset?.key;

const isSameKind = (a, b) =>
    a.nodeName === b.nodeName
    && !keyOf(a) && !keyOf(b)
    && (a.nodeType !== Node.ELEMENT_NODE
        || (a.getAttribute("class") === b.getAttribute("class") && a.dataset.action === b.dataset.action));

function updateChildren(parent, wantedParent) {
    const byKey = new Map([...parent.children].filter(keyOf).map(child => [keyOf(child), child]));
    let next = parent.firstChild; // everything before it is done

    for (const wanted of [...wantedParent.childNodes]) {
        let kept = byKey.get(keyOf(wanted));

        if (!kept && !keyOf(wanted)) {
            kept = next;
            // Text is only compared with what is there; an element may come later.
            while (kept && !isSameKind(kept, wanted)) {
                kept = wanted.nodeType === Node.ELEMENT_NODE ? kept.nextSibling : null;
            }
        }

        if (!kept) {
            parent.insertBefore(wanted, next);
            continue;
        }

        if (kept === next) next = next.nextSibling;
        else parent.insertBefore(kept, next);

        updateNode(kept, wanted);
    }

    while (next) {
        const following = next.nextSibling;
        next.remove();
        next = following;
    }
}

function updateNode(node, wanted) {
    if (node.nodeType !== Node.ELEMENT_NODE) {
        if (node.nodeValue !== wanted.nodeValue) node.nodeValue = wanted.nodeValue;
        return;
    }

    const oldValue = node.getAttribute("value") ?? "";

    for (const { name } of [...node.attributes]) {
        if (!wanted.hasAttribute(name)) node.removeAttribute(name);
    }
    for (const { name, value } of wanted.attributes) {
        if (node.getAttribute(name) !== value) node.setAttribute(name, value);
    }

    updateChildren(node, wanted);

    // What a form shows does not follow its attributes once somebody has used it.
    if (node.localName === "select") {
        node.selectedIndex = Math.max(0, [...node.options].findIndex(option => option.hasAttribute("selected")));
    } else if (node.type === "checkbox" || node.type === "radio") {
        node.checked = wanted.hasAttribute("checked");
    } else if (node.localName === "input") {
        // Never take away what somebody is typing right now.
        const isBeingTyped = node === document.activeElement && node.value !== oldValue;
        if (!isBeingTyped) node.value = wanted.getAttribute("value") ?? "";
    }
}
