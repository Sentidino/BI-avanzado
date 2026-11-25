/** El CRM se navega desde el menú lateral. Cada página comprueba el módulo y la cartera al pedir los datos. */
export default function CrmLayout({ children }: LayoutProps<"/crm">) {
  return children;
}
