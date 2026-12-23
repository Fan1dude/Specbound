// The tags of a project or of one of its versions, each a link to the other
// projects with it.
export function renderTags(text) {
    const list = document.getElementById("buildTags");
    if (!list) return;

    const tags = (text || "").split(",").filter(Boolean);

    list.hidden = !tags.length;
    list.replaceChildren(...tags.map(tag => {
        const item = document.createElement("li");
        const link = document.createElement("a");

        link.className = "badge";
        link.href = `../search.html?scope=tag&q=${encodeURIComponent(tag)}`;
        link.textContent = tag;
        item.append(link);

        return item;
    }));
}
