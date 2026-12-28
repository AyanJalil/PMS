const path = require("path");
const swaggerJsdoc = require("swagger-jsdoc");
const swaggerUi = require("swagger-ui-express");

const swaggerDefinition = {
  openapi: "3.0.0",
  info: {
    title: "Pharmacy Management System API",
    version: "0.1.0",
    description:
      "Every response is { success, message, data }. Send the token from /auth/login in the x-auth-token header.",
  },
  servers: [{ url: "http://localhost:3000/api/", description: "Development server" }],
  components: {
    securitySchemes: {
      "x-auth-token": { type: "apiKey", name: "x-auth-token", in: "header" },
    },
  },
};

const specs = swaggerJsdoc({ swaggerDefinition, apis: [path.join(__dirname, "routes", "*.js").replace(/\\/g, "/")] });

module.exports = { swaggerUi, specs };
