/** Fictional store catalogue from the assignment. Prices and stock are INR / units. */
export const products = Object.freeze(
  [
    { id: 1, name: "Lenovo IdeaPad", category: "laptop", price: 45000, stock: 8, ram: "8GB" },
    { id: 2, name: "ASUS Vivobook", category: "laptop", price: 55000, stock: 5, ram: "16GB" },
    { id: 3, name: "MacBook Air", category: "laptop", price: 90000, stock: 3, ram: "16GB" },
    { id: 4, name: "Dell Inspiron", category: "laptop", price: 60000, stock: 0, ram: "16GB" },
    { id: 5, name: "Logitech Mouse", category: "accessories", price: 1500, stock: 20 },
    { id: 6, name: "Mechanical Keyboard", category: "accessories", price: 3500, stock: 12 },
  ].map(Object.freeze)
);
