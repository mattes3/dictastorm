// The kinds of DDD Elements that Modelers dictate. Everything about the DDD Layer needs them, so they
// stand apart from it.

/** The sorts of services. While nobody has said which one it is, a service is an `undecided_service`. */
export const SERVICE_KINDS = ["application_service", "domain_service", "undecided_service"] as const;

export const DDD_KINDS = ["entity", "value_object", ...SERVICE_KINDS, "factory"] as const;
export type DddKind = (typeof DDD_KINDS)[number];

export const DDD_KIND_NAMES: Record<DddKind, string> = {
    entity: "Entity",
    value_object: "Value Object",
    application_service: "Application Service",
    domain_service: "Domain Service",
    undecided_service: "Service",
    factory: "Factory",
};

export const isService = (kind: DddKind): boolean => SERVICE_KINDS.some((service) => service === kind);

/** Whether it has data, so that a field can hold it: an Entity or a Value Object. */
export const holdsData = (kind: DddKind): boolean => kind === "entity" || kind === "value_object";
