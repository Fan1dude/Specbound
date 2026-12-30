import { escapeHtml, escapeAttribute } from "./escapeHtml.js";

// For a page about one thing (a build, a draft) that doesn't exist or could
// not be loaded. Replaces everything in <main> with the block 404.html uses,
// so that no "Loading..." text, empty section or form stays behind — a form
// that never got its data accepts typing and saves nothing.
//
// Without `link`, the button reloads the page: for a failed request, where
// trying again can help.
//
// The heading gets the focus, so that a screen reader says what happened. Not
// if someone is already busy elsewhere, for example in the search field.
export function renderUnavailablePage({ title, description, link = null }) {
    const main = document.getElementById("main");

    if (!main) return;

    document.title = `${title} | Specbound`;

    main.className = "content-page";
    main.inert = false;
    main.innerHTML = `
        <div class="empty-state">
            <h1 tabindex="-1">${escapeHtml(title)}</h1>
            <p>${escapeHtml(description)}</p>
            ${link
                ? `<a class="btn btn-primary" href="${escapeAttribute(link.href)}">${escapeHtml(link.label)}</a>`
                : `<button type="button" class="btn btn-primary">Try Again</button>`
            }
        </div>
    `;

    main.querySelector("button")?.addEventListener("click", () => window.location.reload());

    if (document.activeElement === document.body) main.querySelector("h1").focus();
}
