const withTM = require("next-transpile-modules")(["ethers"]);

module.exports = withTM({
  future: {
    webpack5: true,
  },
  webpack: (config, options) => {
    if (options.isServer) {
      // Next 10 does not externalize Node's `node:` scheme specifiers (used by
      // @noble/hashes on the server), so mark them as CommonJS externals.
      config.externals.push(async ({ request }) => {
        if (request && request.startsWith("node:")) {
          return `commonjs ${request}`;
        }
        return undefined;
      });
    }

    return config;
  },
});
