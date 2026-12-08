const timingModules =
  /^(?:(?:node:)?(?:timers(?:\/promises)?|perf_hooks)|bun:(?:timers|sleep))$/;
const prohibited = new Set([
  "setTimeout",
  "setInterval",
  "setImmediate",
  "sleep",
  "sleepSync",
  "performance",
  "hrtime",
  "uptime",
  "waitAsync",
  "nanoseconds",
  "Atomics",
  "requestAnimationFrame",
]);

function name(node) {
  return node.name ?? node.value;
}

function fixedDate(node) {
  const parent = node.parent;
  if (parent?.callee === node && parent.type === "NewExpression") {
    return (
      parent.arguments.length > 0 &&
      parent.arguments[0]?.type !== "SpreadElement"
    );
  }
  return (
    parent?.object === node &&
    parent.type === "MemberExpression" &&
    ["parse", "UTC"].includes(name(parent.property))
  );
}

export default {
  meta: { name: "revet-tests" },
  rules: {
    "no-real-time": {
      meta: {
        schema: [],
        messages: {
          realTime: "Use a mock clock or deferred completion in unit tests.",
          integration:
            "Do not import real-time integration fixtures into a unit test.",
        },
      },
      create(context) {
        const report = (node) =>
          context.report({ node, messageId: "realTime" });
        const checkSource = (source) => {
          const value = source?.value;
          if (typeof value !== "string") return;
          if (timingModules.test(value)) report(source);
          if (/(?:^|[/.-])integration(?:[/.-]|$)/.test(value)) {
            context.report({ node: source, messageId: "integration" });
          }
        };
        return {
          ImportDeclaration(node) {
            if (node.importKind !== "type") checkSource(node.source);
          },
          ExportNamedDeclaration(node) {
            checkSource(node.source);
          },
          ExportAllDeclaration(node) {
            checkSource(node.source);
          },
          ImportExpression(node) {
            checkSource(node.source);
          },
          CallExpression(node) {
            if (
              ["require", "getBuiltinModule"].includes(name(node.callee)) ||
              (node.callee.type === "MemberExpression" &&
                ["require", "getBuiltinModule"].includes(
                  name(node.callee.property),
                ))
            ) {
              checkSource(node.arguments[0]);
            }
          },
          MemberExpression(node) {
            if (
              name(node.object) === "AbortSignal" &&
              name(node.property) === "timeout"
            )
              report(node);
          },
          Identifier(node) {
            const parent = node.parent;
            if (
              parent?.type === "MemberExpression" &&
              parent.property === node
            ) {
              if (prohibited.has(node.name) || node.name === "Date")
                report(node);
              return;
            }
            if (
              parent?.type === "Property" &&
              parent.key === node &&
              parent.parent?.type !== "ObjectPattern"
            )
              return;
            if (
              node.name === "AbortSignal" &&
              (parent?.init === node ||
                parent?.right === node ||
                parent?.argument === node)
            )
              report(node);
            if (
              prohibited.has(node.name) ||
              (node.name === "Date" && !fixedDate(node))
            )
              report(node);
          },
          Literal(node) {
            const parent = node.parent;
            if (
              (parent?.type === "MemberExpression" &&
                parent.property === node) ||
              (parent?.type === "Property" &&
                parent.key === node &&
                parent.parent?.type === "ObjectPattern")
            ) {
              if (prohibited.has(node.value) || node.value === "Date")
                report(node);
            }
          },
        };
      },
    },
  },
};
