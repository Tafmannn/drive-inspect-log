/** Native HTML buttons submit their containing form unless told otherwise. */
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      missing: 'Native buttons must declare type="button", "submit", or "reset" explicitly to avoid accidental form submission.',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "button") return;
        const type = node.attributes.find((attribute) =>
          attribute.type === "JSXAttribute" && attribute.name.name === "type");
        if (!type?.value || (type.value.type === "Literal" && !["button", "submit", "reset"].includes(type.value.value))) {
          context.report({ node, messageId: "missing" });
        }
      },
    };
  },
};
